require('dotenv').config();
const path = require('path');
const fs = require('fs');
const serve = require('koa-static');
const Koa = require('koa');
const bodyParser = require('koa-bodyparser');
const prisma = require('./config/database');
const router = require('./routes');
const authenticate = require('./middlewares/authMiddleware');

const app = new Koa();
const PORT = process.env.PORT || 3000;

app.use(async (ctx, next) => {
  try {
    await next();
  } catch (error) {
    ctx.status = error.status || (error.code === 'P2002' ? 409 : error.code === 'P2003' ? 400 : 500);
    const message = error.code === 'P2002'
      ? 'NIM/NIP atau email sudah terdaftar'
      : error.code === 'P2003' ? 'Kamar yang dipilih tidak ditemukan' : error.message;
    ctx.body = { error: ctx.status < 500 ? message : 'Terjadi kesalahan pada server' };
    if (ctx.status === 500) console.error(error);
  }
});

app.use(bodyParser({ jsonLimit: '5mb' }));
app.use(router.routes());
app.use(router.allowedMethods());
app.use(async (ctx, next) => {
  if (!ctx.path.startsWith('/uploads/')) return next();
  await authenticate(ctx, async () => {});
  if (!ctx.state.user) return;

  const uploadRoot = path.resolve(__dirname, '../uploads');
  const relPath = ctx.path.slice('/uploads/'.length);
  const requestedPath = path.resolve(uploadRoot, relPath);
  if (!requestedPath.startsWith(`${uploadRoot}${path.sep}`) || !fs.existsSync(requestedPath)) {
    ctx.throw(404, 'Berkas tidak ditemukan');
  }

  const { role, nim } = ctx.state.user;
  if (role !== 'admin') {
    const dbPath = `/uploads/${relPath.replace(/\\/g, '/')}`;
    let ownerRow = null;
    if (relPath.startsWith('foto_wajah/')) {
      const [row] = await prisma.$queryRaw`
        SELECT p.nim, u.fasil_id FROM presensi p JOIN \`user\` u ON u.nim = p.nim
        WHERE p.foto_wajah = ${dbPath} LIMIT 1`;
      ownerRow = row;
    } else if (relPath.startsWith('bukti_izin/')) {
      const [row] = await prisma.$queryRaw`
        SELECT i.nim, u.fasil_id FROM izin i JOIN \`user\` u ON u.nim = i.nim
        WHERE i.file_bukti = ${dbPath} LIMIT 1`;
      ownerRow = row;
    }
    const allowed = ownerRow && (
      (role === 'penghuni' && ownerRow.nim === nim) ||
      (role === 'fasil' && ownerRow.fasil_id === nim)
    );
    if (!allowed) ctx.throw(403, 'Anda tidak memiliki akses ke berkas ini');
  }

  ctx.type = path.extname(requestedPath);
  ctx.set('X-Content-Type-Options', 'nosniff');
  ctx.body = fs.createReadStream(requestedPath);
});
// Frontend React (hasil `npm run build:frontend`); jika belum di-build, pakai UI lama di /public.
const reactDist = path.join(__dirname, '../frontend/dist');
const hasReactBuild = fs.existsSync(path.join(reactDist, 'index.html'));
app.use(serve(hasReactBuild ? reactDist : path.join(__dirname, '../public')));
if (hasReactBuild) {
  app.use(async (ctx, next) => {
    await next();
    if (ctx.status === 404 && ctx.method === 'GET' && !ctx.path.startsWith('/api')) {
      ctx.type = 'html';
      ctx.body = fs.createReadStream(path.join(reactDist, 'index.html'));
    }
  });
}

async function testConnection() {
  try {
    await prisma.$connect();
    console.log('✅ Berhasil konek ke database MySQL');
  } catch (err) {
    console.error('❌ Gagal konek ke database:', err.message);
  }
}

testConnection();

require('./jobs/autoAlpa').startAutoAlpa();

app.listen(PORT, () => {
  console.log(`🚀 Server Koa berjalan di http://localhost:${PORT}`);
});