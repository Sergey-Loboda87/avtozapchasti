// Изолированные каталоги для тестов (загружаются до импорта config.ts)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autoparts-test-'));
process.env.TMP_DIR = path.join(root, 'tmp');
process.env.UPLOAD_DIR = path.join(root, 'uploads');
process.env.PGLITE_DIR = path.join(root, 'pglite');
process.env.PUBLIC_DIR = path.join(root, 'public');
process.env.JWT_SECRET = 'test-secret';
