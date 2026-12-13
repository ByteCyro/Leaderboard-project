import { fail } from './http.mjs';

const invalid = () => fail(415, 'Choose a playable H.264 MP4 file.');
const tooLong = seconds => fail(400, `Choose a video up to ${seconds} seconds long.`);

function* boxes(data, start = 0, end = data.length) {
  for (let offset = start, count = 0; offset < end;) {
    if (++count > 4096 || end - offset < 8) invalid();
    const type = data.toString('latin1', offset + 4, offset + 8);
    let size = data.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      if (end - offset < 16) invalid();
      size = Number(data.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (!size) size = end - offset;
    if (size < header || size > end - offset) invalid();
    yield { type, start:offset + header, end:offset + size };
    offset += size;
  }
}

const children = (data, parent) => [...boxes(data, parent.start, parent.end)];
function requireBox(list, type) {
  const box = list.find(item => item.type === type);
  if (!box) invalid();
  return box;
}

function durationHeader(data, box, track = false) {
  const at = box.start;
  const version = data[at];
  if (version !== 0 && version !== 1) invalid();
  const scaleAt = at + (version === 1 ? 20 : 12);
  const durationAt = scaleAt + (track ? 8 : 4);
  if (box.end < durationAt + (version === 1 ? 8 : 4)) invalid();
  return {
    scale:track ? null : data.readUInt32BE(scaleAt),
    duration:version === 1 ? Number(data.readBigUInt64BE(durationAt)) : data.readUInt32BE(durationAt),
  };
}

function tableSize(data, box, entrySize) {
  if (box.end - box.start < 8) invalid();
  const count = data.readUInt32BE(box.start + 4);
  if (count * entrySize !== box.end - box.start - 8) invalid();
  return count;
}

// The sample timing tables determine playback even when the container headers understate it.
function sampleTimeline(data, stts, ctts, check) {
  const count = tableSize(data, stts, 8);
  const offsets = ctts ? tableSize(data, ctts, 8) : 0;
  const signed = ctts && data[ctts.start] === 1;
  if (!count || (ctts && (!offsets || data[ctts.start] > 1))) invalid();
  let time = 0, samples = 0, earliest = Infinity, latest = -Infinity;
  let offsetIndex = 0, remaining = 0, shift = 0;
  for (let i = 0; i < count; i++) {
    const row = stts.start + 8 + i * 8;
    let frames = data.readUInt32BE(row);
    const delta = data.readUInt32BE(row + 4);
    if (!frames || !delta) invalid();
    samples += frames;
    check(time + frames * delta);
    if (!ctts) {
      time += frames * delta;
      continue;
    }
    while (frames) {
      if (!remaining) {
        if (offsetIndex >= offsets) invalid();
        const start = ctts.start + 8 + offsetIndex++ * 8;
        remaining = data.readUInt32BE(start);
        shift = signed ? data.readInt32BE(start + 4) : data.readUInt32BE(start + 4);
        if (!remaining) invalid();
      }
      const run = Math.min(frames, remaining);
      earliest = Math.min(earliest, time + shift);
      time += delta * run;
      latest = Math.max(latest, time + shift);
      frames -= run;
      remaining -= run;
    }
  }
  if (remaining || offsetIndex !== offsets) invalid();
  return { samples, duration:ctts ? Math.max(time, latest - earliest) : time };
}

function validateVideoTrack(data, table, samples, mediaData) {
  const sizes = requireBox(table, 'stsz');
  if (sizes.end - sizes.start < 12) invalid();
  const uniform = data.readUInt32BE(sizes.start + 4);
  if (data.readUInt32BE(sizes.start + 8) !== samples ||
    sizes.end - sizes.start - 12 !== (uniform ? 0 : samples * 4)) invalid();
  const description = requireBox(table, 'stsd');
  if (description.end - description.start < 8) invalid();
  const codecs = [...boxes(data, description.start + 8, description.end)];
  if (codecs.length !== 1 || data.readUInt32BE(description.start + 4) !== 1) invalid();
  const [codec] = codecs;
  if (!['avc1','avc3'].includes(codec.type) || codec.end - codec.start < 78) invalid();
  const config = requireBox([...boxes(data, codec.start + 78, codec.end)], 'avcC');
  if (config.end - config.start < 7 || data[config.start] !== 1) invalid();
  const width = data.readUInt16BE(codec.start + 24), height = data.readUInt16BE(codec.start + 26);
  if (!width || !height) invalid();

  const offsets = table.find(box => box.type === 'stco') ?? requireBox(table,'co64');
  const large = offsets.type === 'co64';
  if (!tableSize(data,offsets,large ? 8 : 4)) invalid();
  const firstOffset = large ? Number(data.readBigUInt64BE(offsets.start + 8)) : data.readUInt32BE(offsets.start + 8);
  const firstSize = uniform || data.readUInt32BE(sizes.start + 12);
  const end = firstOffset + firstSize;
  if (!firstSize || !mediaData.some(box => firstOffset >= box.start && end <= box.end)) invalid();
  const prefixSize = (data[config.start + 4] & 3) + 1;
  let picture = false;
  for (let cursor = firstOffset; cursor < end;) {
    if (end - cursor < prefixSize) invalid();
    const portion = data.readUIntBE(cursor,prefixSize);
    cursor += prefixSize;
    if (!portion || portion > end - cursor) invalid();
    picture ||= [1,2,5,19,20,21].includes(data[cursor] & 31);
    cursor += portion;
  }
  if (!picture) invalid();
}

export function inspectVideo(data, seconds) {
  const file = [...boxes(data)];
  const type = requireBox(file,'ftyp');
  const mediaData = file.filter(box => box.type === 'mdat' && box.end > box.start);
  if (type.end - type.start < 8 || !mediaData.length || file.some(box => box.type === 'moof')) invalid();
  const movie = children(data, requireBox(file,'moov'));
  if (movie.some(box => box.type === 'mvex')) invalid();
  const header = durationHeader(data,requireBox(movie,'mvhd'));
  let durationMs = 0, hasVideo = false;
  function check(duration, scale) {
    if (!scale) invalid();
    if (duration > seconds * scale) tooLong(seconds);
    durationMs = Math.max(durationMs, Math.ceil(duration * 1000 / scale));
  }
  check(header.duration, header.scale);
  for (const trackBox of movie.filter(box => box.type === 'trak')) {
    const track = children(data,trackBox);
    const media = children(data,requireBox(track,'mdia'));
    const handler = requireBox(media,'hdlr');
    if (handler.end - handler.start < 12) invalid();
    const type = data.toString('latin1', handler.start + 8, handler.start + 12);
    if (type !== 'vide' && type !== 'soun') continue;
    const mediaHeader = durationHeader(data,requireBox(media,'mdhd'));
    check(mediaHeader.duration, mediaHeader.scale);
    check(durationHeader(data,requireBox(track,'tkhd'),true).duration, header.scale);
    const editList = track.find(box => box.type === 'edts');
    if (editList) {
      const list = requireBox(children(data,editList),'elst');
      const version = data[list.start];
      if (version !== 0 && version !== 1) invalid();
      const size = version === 1 ? 20 : 12;
      const count = tableSize(data,list,size);
      let time = 0;
      for (let index = 0; index < count; index++) {
        const offset = list.start + 8 + index * size;
        time += version === 1 ? Number(data.readBigUInt64BE(offset)) : data.readUInt32BE(offset);
        check(time,header.scale);
      }
    }
    const table = children(data,requireBox(children(data,requireBox(media,'minf')),'stbl'));
    const timeline = sampleTimeline(data,requireBox(table,'stts'),table.find(box => box.type === 'ctts'),
      amount => { if (amount > seconds * mediaHeader.scale) tooLong(seconds); });
    check(timeline.duration, mediaHeader.scale);
    if (type === 'vide') {
      if (hasVideo) invalid();
      validateVideoTrack(data,table,timeline.samples,mediaData);
      hasVideo = true;
    }
  }
  if (!hasVideo || !durationMs) invalid();
  return { durationMs };
}

export function mediaRange(header, length) {
  if (!header) return { start:0, end:length - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0,length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(length - 1,Number(match[2])) : length - 1;
  return start <= end ? { start, end } : null;
}
