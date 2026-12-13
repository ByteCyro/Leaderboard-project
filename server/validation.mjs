import { artworkLimit, inspectArtwork } from './artwork.mjs';
import { fail } from './http.mjs';
import { artworkCategories, videoPlacements } from './shop.mjs';
import { xpPacks } from './xp.mjs';

export const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const validUuid = new RegExp('^' + uuid + '$', 'i');
const empty = {};
const text = (max, required = false) => value =>
  typeof value === 'string' && value.length <= max && (!required || Boolean(value.trim())) && !value.includes('\0');
const pattern = regex => value => typeof value === 'string' && regex.test(value);
const integer = (min = 1, max = Number.MAX_SAFE_INTEGER) => value => Number.isSafeInteger(value) && value >= min && value <= max;
const flag = value => typeof value === 'boolean';
const oneOf = values => value => values.includes(value);
const handle = value => text(32, true)(value) && /^@?[a-z0-9][a-z0-9._-]{0,29}$/i.test(value.trim());
const reference = text(160, true);
const packId = oneOf(xpPacks.map(pack => pack.id));
const id = pattern(validUuid);

export const schemas = {
  profile: { handle:[handle], name:[text(64, true)], bio:[text(320)], slogan:[text(120)],
    course:[text(100)], year:[text(40)], instagram:[text(160)], linkLabel:[text(64)], linkUrl:[text(2048)],
    frame:[text(32)], avatar:[text(2048)], pickOptIn:[flag] },
  order: { packId, attemptId:[id] },
  payment: {
    razorpay_order_id:pattern(/^order_[A-Za-z0-9_-]{1,100}$/),
    razorpay_payment_id:pattern(/^pay_[A-Za-z0-9_-]{1,100}$/),
    razorpay_signature:pattern(/^[a-f0-9]{64}$/i),
  },
  shopOrder: { amountPaise:integer() },
  placement: { placement:oneOf(videoPlacements) },
  contact: { name:text(64,true), email:text(254,true), subject:text(100,true), message:text(1800,true) },
  report: { handle, reason:text(500,true) },
  campaign: { startDate:pattern(/^\d{4}-\d{2}-\d{2}$/) },
  sale: { handle, packId, reference },
  saleRefund: { reference, refundedPaise:integer() },
  instructions: { instructions:text(800) },
  catalog: { amountPaise:integer(), active:flag },
  shopItem: { creationKey:[id], category:[oneOf(artworkCategories)], name:text(64,true),
    description:[text(240)], amountPaise:integer(), active:flag, removeArtwork:[flag] },
  milestone: { creationKey:[id], name:text(64,true), xp:integer(), enabled:flag, removeArtwork:[flag] },
  border: { enabled:flag, color:pattern(/^#[a-f0-9]{6}$/i), thickness:integer(1,16),
    stroke:oneOf(['solid','dashed','dotted','double']), glow:integer(0,30), slice:integer(5,45), removeArtwork:[flag] },
  reference: { reference },
  contactStatus: { status:oneOf(['open','resolved']) },
  payout: { rank:integer(1,5), amountPaise:integer(), reference },
  moderate: { handle, hidden:flag },
  pick: { handle:value => value === null || handle(value) },
  verification: { code:pattern(/^\d{6}$/) },
};

const querySchemas = new Map([
  ['/api/me/videos', { title:[text(60)] }],
  ['/api/admin', { order:[text(64)] }],
  ['/api/admin/students', { q:[text(64)] }],
  ['/auth/google', { returnTo:[text(2048)], reauth:[oneOf(['1'])] }],
  ['/auth/callback', {
    flow:[pattern(/^[A-Za-z0-9_-]{43}$/)], code:[text(2048,true)], error:[text(128)],
    error_code:[text(128)], error_description:[text(2048)],
  }],
]);

function validate(fields, schema) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) fail(400, 'Expected form fields.');
  if (Object.keys(fields).some(key => !Object.hasOwn(schema, key))) fail(400, 'An unexpected field was sent.');
  for (const [key, rule] of Object.entries(schema)) {
    const optional = Array.isArray(rule);
    if (!Object.hasOwn(fields, key) && optional) continue;
    if (!(optional ? rule[0] : rule)(fields[key])) fail(400, 'Check the ' + key + ' field.');
  }
  return fields;
}

export function readQuery(url) {
  const fields = Object.create(null);
  for (const [name, value] of url.searchParams) {
    if (Object.hasOwn(fields, name)) fail(400, 'A query parameter was repeated.');
    fields[name] = value;
  }
  return validate(fields, querySchemas.get(url.pathname) ?? empty);
}

export function mediaType(request) {
  return (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
}

export async function readBytes(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) fail(413, 'This upload is too large.');
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) fail(413, 'This upload is too large.');
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

function parseFields(value, schema) {
  let fields;
  try { fields = JSON.parse(value); }
  catch { fail(400, 'Invalid JSON.'); }
  return validate(fields, schema);
}

export async function readJson(request, schema = empty) {
  const type = mediaType(request);
  if (type && type !== 'application/json') fail(415, 'Send this request as JSON.');
  const data = await readBytes(request, 20_000);
  if (data.length === 0 && schema === empty) return {};
  if (!type) fail(415, 'Send this request as JSON.');
  let decoded;
  try { decoded = new TextDecoder('utf-8', { fatal:true }).decode(data); }
  catch { fail(400, 'Send valid UTF-8 JSON.'); }
  return parseFields(decoded, schema);
}

export async function readArtwork(request, schema) {
  if (mediaType(request) !== 'multipart/form-data') {
    return { fields:await readJson(request, schema), upload:null };
  }
  const data = await readBytes(request, artworkLimit + 24 * 1024);
  let form;
  try {
    form = await new Response(data, { headers:{ 'Content-Type':request.headers.get('content-type') } }).formData();
  } catch { fail(400, 'The artwork form could not be read.'); }
  if ([...form.keys()].some(key => !['fields', 'artwork'].includes(key)) ||
      form.getAll('fields').length !== 1 || typeof form.get('fields') !== 'string' || form.getAll('artwork').length > 1) {
    fail(400, 'Send one set of fields and at most one artwork file.');
  }
  const fields = parseFields(form.get('fields'), schema);
  const file = form.get('artwork');
  if (!file) return { fields, upload:null };
  if (typeof file === 'string' || !file.size) fail(400, 'Choose an artwork file.');
  if (file.size > artworkLimit) fail(413, 'Choose an image up to 5 MiB.');
  if (fields.removeArtwork) fail(400, 'Uncheck Remove artwork before uploading its replacement.');
  return { fields, upload:inspectArtwork(Buffer.from(await file.arrayBuffer())) };
}
