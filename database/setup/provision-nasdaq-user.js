import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createDatabase } from '../../backend/db.js';

const { DB_SOCKET, DB_USER, DB_NAME, DB_PASSWORD } = process.env;
if (!process.stdin.isTTY || !DB_SOCKET || !/^[a-zA-Z0-9_]+$/.test(DB_USER ?? '') ||
    !/^[a-zA-Z0-9_]+$/.test(DB_NAME ?? '') || !DB_PASSWORD || /[\u0000-\u001f]/.test(DB_PASSWORD)) {
  console.error('VS Code 터미널에서 실행하고 로컬 .env의 DB_SOCKET, DB_USER, DB_NAME, DB_PASSWORD를 확인하세요.');
  process.exit(1);
}

const client = existsSync('/usr/local/mysql/bin/mysql') ? '/usr/local/mysql/bin/mysql' : 'mysql';
const account = `'${DB_USER}'@'localhost'`;
const password = DB_PASSWORD.replaceAll("'", "''");
const sql = `SET SESSION sql_mode = 'NO_BACKSLASH_ESCAPES';
CREATE USER ${account} IDENTIFIED BY '${password}';
GRANT SELECT ON \`${DB_NAME}\`.\`stocks\` TO ${account};
GRANT SELECT, INSERT, UPDATE ON \`${DB_NAME}\`.\`candles\` TO ${account};`;

console.log(`${DB_NAME}의 로컬 수집 계정 ${DB_USER}을 생성합니다. MySQL 관리자의 비밀번호를 입력하세요.`);
const result = spawnSync(client, ['--no-defaults', '--protocol=SOCKET', '--socket', DB_SOCKET, '--user=root', '--password', '--batch'], {
  input: sql,
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (result.status !== 0) {
  console.error('MySQL 계정을 생성하지 못했습니다. 같은 이름의 기존 계정은 이 명령으로 수정되지 않습니다.');
  process.exit(1);
}

const db = createDatabase();
try {
  const [[{ count }]] = await db.query('SELECT COUNT(*) AS count FROM stocks');
  console.log(`MySQL 연결 확인: ${count}개 종목을 조회했습니다.`);
} catch (error) {
  console.error('계정 생성 후 접속 확인 실패:', error.code || error.name);
  process.exitCode = 1;
} finally {
  await db.end();
}
