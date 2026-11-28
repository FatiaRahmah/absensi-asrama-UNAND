const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../config/database');

const viewPermissions = {
	penghuni: ['view-camera', 'view-riwayat'],
	fasil: ['view-fasilitator', 'view-riwayat-fasil'],
	admin: ['view-admin-monitoring', 'view-admin-pengguna', 'view-admin-riwayat']
};

const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;

function checkLoginRateLimit(key) {
	const now = Date.now();
	const entry = loginAttempts.get(key);
	if (!entry || now - entry.start > LOGIN_WINDOW_MS) {
		loginAttempts.set(key, { count: 1, start: now });
		return;
	}
	entry.count += 1;
	if (entry.count > MAX_LOGIN_ATTEMPTS) {
		const err = new Error('Terlalu banyak percobaan login. Silakan coba lagi dalam 5 menit');
		err.status = 429;
		throw err;
	}
}

function serializeUser(user) {
	const role = user.role || 'penghuni';
	return {
		id: user.nim,
		nim: user.nim,
		name: user.nama,
		email: user.email,
		created_at: user.created_at,
		role: role,
		roleTitle: role === 'penghuni' ? 'Penghuni' : role === 'fasil' ? 'Fasilitator' : 'Administrator',
		avatar: '',
		allowedViews: viewPermissions[role] || [],
		kamar: user.no_kamar ? { no_kamar: user.no_kamar, lantai: user.lantai, gedung: user.nama_gedung } : null,
		gedung: user.pj_nama_gedung || user.nama_gedung || null,
		fasilNama: user.fasil_nama || null
	};
}

const USER_DETAIL_SELECT = `
	SELECT u.nim, u.nama, u.email, u.password, u.kamar_id, u.role, u.aktif, u.created_at,
	       k.no_kamar, k.lantai, g.nama AS nama_gedung,
	       pj_g.nama AS pj_nama_gedung, f.nama AS fasil_nama
	FROM \`user\` u
	LEFT JOIN kamar k ON k.id = u.kamar_id
	LEFT JOIN gedung g ON g.id = k.gedung_id
	LEFT JOIN gedung pj_g ON pj_g.id = u.gedung_id
	LEFT JOIN \`user\` f ON f.nim = u.fasil_id`;

async function login(ctx) {
	const { identifier, password } = ctx.request.body || {};
	if (!process.env.JWT_SECRET) ctx.throw(500, 'JWT_SECRET belum dikonfigurasi di file .env');
	if (!identifier || !password) {
		ctx.throw(400, 'NIM/NIP/email dan password wajib diisi');
	}
	checkLoginRateLimit(`${ctx.ip}:${String(identifier).trim().toLowerCase()}`);

	const users = await prisma.$queryRawUnsafe(
		`${USER_DETAIL_SELECT} WHERE u.nim = ? OR u.email = ? LIMIT 1`,
		identifier, identifier
	);
	const user = users[0];
	if (user && !user.aktif) ctx.throw(403, 'Akun dinonaktifkan. Hubungi admin asrama');
	const isBcryptHash = user && /^\$2[aby]\$\d{2}\$/.test(user.password);
	const passwordIsValid = user && (isBcryptHash
		? await bcrypt.compare(password, user.password)
		: password === user.password);

	if (!passwordIsValid) {
		ctx.throw(401, 'NIM/NIP/email atau password tidak valid');
	}
	loginAttempts.delete(`${ctx.ip}:${String(identifier).trim().toLowerCase()}`);

	if (!isBcryptHash) {
		const upgradedPassword = await bcrypt.hash(password, 12);
		await prisma.$executeRaw`
			UPDATE \`user\`
			SET password = ${upgradedPassword}
			WHERE nim = ${user.nim} AND password = ${user.password}
		`;
	}

	const token = jwt.sign(
		{ nim: user.nim, role: user.role || 'penghuni' },
		process.env.JWT_SECRET,
		{ expiresIn: '12h' }
	);

	ctx.body = { token, user: serializeUser(user) };
}

async function me(ctx) {
	const users = await prisma.$queryRawUnsafe(
		`${USER_DETAIL_SELECT} WHERE u.nim = ? LIMIT 1`,
		ctx.state.user.nim
	);
	const user = users[0];
	if (!user) ctx.throw(404, 'Akun tidak ditemukan');
	ctx.body = { user: serializeUser(user) };
}

async function changePassword(ctx) {
	const { currentPassword, newPassword } = ctx.request.body || {};
	if (!currentPassword || !newPassword) {
		ctx.throw(400, 'Password lama dan password baru wajib diisi');
	}
	if (String(newPassword).length < 6) {
		ctx.throw(400, 'Password baru minimal 6 karakter');
	}
	const [user] = await prisma.$queryRaw`
		SELECT nim, password FROM \`user\` WHERE nim = ${ctx.state.user.nim} LIMIT 1
	`;
	if (!user) ctx.throw(404, 'Akun tidak ditemukan');

	const isBcryptHash = /^\$2[aby]\$\d{2}\$/.test(user.password);
	const valid = isBcryptHash
		? await bcrypt.compare(currentPassword, user.password)
		: currentPassword === user.password;
	if (!valid) ctx.throw(401, 'Password lama tidak sesuai');

	const hashed = await bcrypt.hash(newPassword, 12);
	await prisma.$executeRaw`UPDATE \`user\` SET password = ${hashed} WHERE nim = ${user.nim}`;
	ctx.body = { success: true, message: 'Password berhasil diperbarui' };
}

module.exports = { login, me, changePassword, serializeUser };
