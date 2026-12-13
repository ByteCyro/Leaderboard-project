import { fail } from './http.mjs';

export const artworkLimit = 5 * 1024 ** 2;

const starts = (data, text, offset = 0) => data.toString('ascii',offset,offset + text.length) === text;
const pngSignature = Buffer.from([137,80,78,71,13,10,26,10]);
const invalid = () => fail(415, 'Choose a valid PNG, WebP, GIF or JPEG image.');

function png(data) {
  if (data.length < 45 || data.readUInt32BE(8) !== 13 || !starts(data,'IHDR',12)) invalid();
  const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
  let animated = false, pixels = false;
  for (let offset = 33; offset + 12 <= data.length;) {
    const size = data.readUInt32BE(offset);
    const type = data.toString('ascii',offset + 4,offset + 8);
    const end = offset + size + 12;
    if (end > data.length) invalid();
    if (type === 'acTL' && size === 8) animated = data.readUInt32BE(offset + 8) > 1;
    if (type === 'IDAT' && size) pixels = true;
    if (type === 'IEND' && !size && pixels && end === data.length) return {width,height,animated,mime:'image/png'};
    offset = end;
  }
  invalid();
}

function webp(data) {
  if (data.length < 21 || !starts(data,'WEBP',8) || data.readUInt32LE(4) !== data.length - 8) invalid();
  let width = 0, height = 0, animated = false, pixels = false;
  for (let offset = 12; offset < data.length;) {
    if (offset + 8 > data.length) invalid();
    const size = data.readUInt32LE(offset + 4);
    const type = data.toString('ascii',offset,offset + 4), start = offset + 8;
    if (start + size + (size % 2) > data.length) invalid();
    if (type === 'VP8X' && size === 10) {
      animated = Boolean(data[start] & 2);
      width = data.readUIntLE(start + 4,3) + 1;
      height = data.readUIntLE(start + 7,3) + 1;
    } else if (type === 'VP8L' && size > 5 && data[start] === 47) {
      const dimensions = data.readUInt32LE(start + 1);
      width ||= (dimensions & 16383) + 1;
      height ||= ((dimensions >>> 14) & 16383) + 1;
      pixels = true;
    } else if (type === 'VP8 ' && size > 10 && data.readUIntBE(start + 3,3) === 0x9d012a) {
      width ||= data.readUInt16LE(start + 6) & 16383;
      height ||= data.readUInt16LE(start + 8) & 16383;
      pixels = true;
    } else if (type === 'ANMF' && animated && size > 24) pixels = true;
    offset = start + size + (size % 2);
  }
  if (!pixels) invalid();
  return {width,height,animated,mime:'image/webp'};
}

function gif(data) {
  if (data.length < 14 || data.at(-1) !== 59) invalid();
  const width = data.readUInt16LE(6), height = data.readUInt16LE(8);
  const paletteSize = flags => flags & 128 ? 3 * (2 ** ((flags & 7) + 1)) : 0;
  let offset = 13 + paletteSize(data[10]), frames = 0;
  while (offset < data.length) {
    const tag = data[offset++];
    if (tag === 59 && frames && offset === data.length) return {width,height,animated:frames > 1,mime:'image/gif'};
    if (tag === 44 && offset + 9 < data.length) {
      offset += 10 + paletteSize(data[offset + 8]);
      frames++;
    } else if (tag === 33 && offset < data.length) offset++;
    else invalid();
    while (offset < data.length && data[offset]) offset += 1 + data[offset];
    if (offset >= data.length) invalid();
    offset++;
  }
  invalid();
}

function jpeg(data) {
  if (data.length < 12 || data.at(-2) !== 255 || data.at(-1) !== 217) invalid();
  let offset = 2, width = 0, height = 0;
  while (offset + 4 < data.length && data[offset] === 255) {
    while (data[offset] === 255) offset++;
    const marker = data[offset++];
    if (offset + 2 > data.length) invalid();
    const size = data.readUInt16BE(offset);
    if (size < 2 || offset + size > data.length) invalid();
    if ([192,193,194].includes(marker) && size >= 8) {
      height = data.readUInt16BE(offset + 3);
      width = data.readUInt16BE(offset + 5);
    }
    if (marker === 218 && width && height && offset + size < data.length - 2) return {width,height,animated:false,mime:'image/jpeg'};
    offset += size;
  }
  invalid();
}

export function inspectArtwork(data) {
  if (data.length > artworkLimit) fail(413, 'Artwork must be 5 MiB or smaller.');
  let image;
  if (data.subarray(0,8).equals(pngSignature)) image = png(data);
  else if (starts(data,'RIFF')) image = webp(data);
  else if (starts(data,'GIF87a') || starts(data,'GIF89a')) image = gif(data);
  else if (data[0] === 255 && data[1] === 216) image = jpeg(data);
  else invalid();
  if (!image.width || !image.height || image.width > 4096 || image.height > 4096) {
    fail(400, 'Choose artwork up to 4,096 pixels wide and tall.');
  }
  return { ...image, data };
}
