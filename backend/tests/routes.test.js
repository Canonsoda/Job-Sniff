/**
 * Signup, settings and upload, through the real routes and controllers.
 *
 * No database or network: Mongoose calls are stubbed with arrays, and the AI
 * service and Elasticsearch are small local HTTP servers.
 */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Must happen before the app is imported. Uploads go to <cwd>/uploads and
// dotenv reads <cwd>/.env, so a temp folder keeps both away from the real ones.
const startDir = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobsniff-test-'));
process.chdir(tmp);

let llmData;
let esUp;
const servers = [];
const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};
const fake = (reply) => (req, res) => {
  req.resume();
  req.on('end', () => {
    const { status = 200, body } = reply();
    res.writeHead(status, {
      'content-type': 'application/json',
      'x-elastic-product': 'Elasticsearch',
    });
    res.end(JSON.stringify(body));
  });
};

Object.assign(process.env, {
  JWT_SECRET: 'test-secret',
  STORAGE_DRIVER: 'local',
  ELASTICSEARCH_API: 'x',
  CV_LLM_URL: await listen(fake(() => ({ body: { extractedData: llmData } }))),
  ELASTICSEARCH_URL: await listen(
    fake(() => (esUp ? { body: {} } : { status: 400, body: { error: { type: 'down' } } }))
  ),
});

const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: User } = await import('../models/user.model.js');
const { default: Resume } = await import('../models/resume.model.js');
const { mailTransporter } = await import('../config/mail.js');
const { registerUser } = await import('../controller/user.controller.js');
const { default: userRoute } = await import('../routes/user.route.js');
const { default: resumeRoute } = await import('../routes/resume.route.js');

let users;
let resumes;
let hr;
let api;
let auth;
const realConsoleError = console.error;

const saveInto = (list) =>
  async function save() {
    await this.validate();
    if (!list().includes(this)) list().push(this);
    return this;
  };
/** Awaitable that also supports .lean() and .select().lean(), like a Query. */
const query = (doc) =>
  Object.assign(Promise.resolve(doc), {
    lean: async () => doc,
    select: () => ({ lean: async () => doc }),
  });

before(async () => {
  User.prototype.save = saveInto(() => users);
  User.findOne = ({ emailId, _id }) =>
    query(users.find((u) => u.emailId === emailId && !_id?.$ne?.equals(u._id)) || null);
  User.findById = (id) => query(users.find((u) => u._id.equals(id)) || null);
  Resume.prototype.save = saveInto(() => resumes);
  Resume.deleteOne = async ({ _id }) => {
    resumes = resumes.filter((r) => !r._id.equals(_id));
  };

  const app = express();
  app.use(express.json());
  app.post('/register', registerUser);
  app.use('/user', userRoute);
  app.use('/resume', resumeRoute);
  api = await listen(app);
  console.error = () => {}; // failures below are deliberate
});

beforeEach(() => {
  esUp = true;
  llmData = { name: 'A', email: 'a@example.com', skills: ['Python'], cgpa: '8' };
  resumes = [];
  hr = new User({
    name: 'H',
    emailId: 'hr@example.com',
    password: 'hash',
    role: 'hr',
    recruiterDetails: { companyName: 'Acme', jobTitle: 'Lead' },
  });
  users = [hr];
  auth = { authorization: `Bearer ${jwt.sign({ id: hr._id }, process.env.JWT_SECRET)}` };
  for (const f of fs.readdirSync('uploads')) fs.unlinkSync(path.join('uploads', f));
});

after(() => {
  console.error = realConsoleError;
  servers.forEach((s) => { s.close(); s.closeAllConnections(); });
  process.chdir(startDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

const sendJson = async (method, url, body) => {
  const res = await fetch(api + url, {
    method,
    headers: { ...auth, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const upload = async (url, field, names) => {
  const form = new FormData();
  names.forEach((n) => form.append(field, new Blob(['%PDF'], { type: 'application/pdf' }), n));
  const res = await fetch(api + url, { method: 'POST', headers: auth, body: form });
  return { status: res.status, body: await res.json() };
};
const storedFiles = () => fs.readdirSync('uploads').length;

test('signup succeeds even when the welcome email fails', async () => {
  mailTransporter.sendMail = async () => { throw new Error('SMTP blocked'); };
  const { status, body } = await sendJson('POST', '/register', {
    user: { name: 'N', emailId: 'new@example.com', password: 'pw' },
  });
  assert.equal(status, 201);
  assert.ok(body.token);
});

test('signup does not wait for a mail server that never answers', { timeout: 5000 }, async () => {
  mailTransporter.sendMail = () => new Promise(() => {});
  const { status } = await sendJson('POST', '/register', {
    user: { name: 'N', emailId: 'new@example.com', password: 'pw' },
  });
  assert.equal(status, 201);
});

test('profile returns the saved recruiter details and no password', async () => {
  const { body } = await sendJson('GET', '/user/profile');
  assert.equal(body.user.emailId, 'hr@example.com');
  assert.equal(body.user.recruiterDetails.companyName, 'Acme');
  assert.equal(body.user.password, undefined);
});

test('updating one recruiter field keeps the others', async () => {
  const { status } = await sendJson('PATCH', '/user/hr/settings', {
    recruiterDetails: { jobTitle: 'Director' },
  });
  assert.equal(status, 200);
  assert.equal(hr.recruiterDetails.companyName, 'Acme');
  assert.equal(hr.recruiterDetails.jobTitle, 'Director');
});

test('a successful upload keeps one record and one file', async () => {
  const { status } = await upload('/resume/upload', 'resume', ['a.pdf']);
  assert.equal(status, 201);
  assert.equal(resumes.length, 1);
  assert.ok(fs.existsSync(path.join('uploads', resumes[0].storedFileName)));
});

test('if indexing fails, neither the record nor the file is left behind', async () => {
  esUp = false;
  const { status } = await upload('/resume/upload', 'resume', ['a.pdf']);
  assert.equal(status, 500);
  assert.equal(resumes.length, 0);
  assert.equal(storedFiles(), 0);
});

test('if the record cannot be removed, its file is kept', async () => {
  esUp = false;
  const realDelete = Resume.deleteOne;
  Resume.deleteOne = async () => { throw new Error('connection lost'); };
  try {
    await upload('/resume/upload', 'resume', ['a.pdf']);
  } finally {
    Resume.deleteOne = realDelete;
  }
  assert.equal(resumes.length, 1);
  assert.equal(storedFiles(), 1);
});

test('bulk upload cleans up failures the same way', async () => {
  esUp = false;
  const { body } = await upload('/resume/upload-multiple', 'resumes', ['a.pdf', 'b.pdf']);
  assert.deepEqual(body.summary, { total: 2, successful: 0, failed: 2 });
  assert.equal(resumes.length, 0);
  assert.equal(storedFiles(), 0);
});

for (const [skills, expected] of [['Python, SQL', ['Python', 'SQL']], [null, []]]) {
  test(`skills returned as ${JSON.stringify(skills)} still upload`, async () => {
    llmData.skills = skills;
    const { status } = await upload('/resume/upload', 'resume', ['a.pdf']);
    assert.equal(status, 201);
    assert.deepEqual([...resumes[0].extractedData.skills], expected);
  });
}
