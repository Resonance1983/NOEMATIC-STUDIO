import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export function codegraphDirectory() {
  const name = process.env.CODEGRAPH_DIR?.trim();
  return name && name !== '.' && !name.includes('..') && !/[\\/:]/.test(name) && !isAbsolute(name)
    ? name
    : '.codegraph';
}

export function hasCodegraphIndex(projectRoot) {
  if (!projectRoot) return false;
  const file = join(projectRoot, codegraphDirectory(), 'codegraph.db');
  let fd;
  try {
    if (!statSync(file).isFile()) return false;
    fd = openSync(file, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 100) return false;
    const header = Buffer.alloc(16);
    return readSync(fd, header, 0, header.length, 0) === header.length &&
      header.toString('latin1') === 'SQLite format 3\0';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
