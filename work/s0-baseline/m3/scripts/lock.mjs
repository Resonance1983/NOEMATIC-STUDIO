import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const occupied = new Set(['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES', 'EBUSY']);

export function processIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function lockIsAvailable(path, staleMs) {
  try {
    const entry = await lstat(path);
    if (!entry.isDirectory() || Date.now() - entry.mtimeMs < staleMs) return false;
    let owner = null;
    try {
      owner = JSON.parse(await readFile(join(path, 'owner.json'), 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) {
        await rename(path, `${path}.corrupt-${randomUUID()}`);
        return true;
      }
      if (error.code !== 'ENOENT') throw error;
    }
    if (!owner) {
      // Legacy locks were empty directories. A newly published lock is never empty.
      await rmdir(path);
      return true;
    }
    const validSchema =
      typeof owner === 'object' &&
      owner !== null &&
      /^[a-f0-9-]{36}$/.test(owner.id) &&
      Number.isSafeInteger(owner.pid) &&
      owner.pid >= 1;
    if (!validSchema) {
      await rename(path, `${path}.corrupt-${randomUUID()}`);
      return true;
    }
    if (owner.host !== hostname() || processIsAlive(owner.pid)) return false;
    // Keep the non-empty tombstone. A second contender using this same stale
    // token cannot rename a freshly acquired lock over it.
    await rename(path, `${path}.stale-${owner.id}`);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    if (occupied.has(error.code)) return false;
    throw error;
  }
}

export async function withLock(path, { staleMs, waitMs, busyMessage }, action) {
  const id = randomUUID();
  const candidate = `${path}.${id}`;
  const end = Date.now() + waitMs;
  await mkdir(candidate);
  try {
    await writeFile(join(candidate, 'owner.json'), JSON.stringify({ id, host: hostname(), pid: process.pid }), { flag: 'wx' });
    for (;;) {
      if (await lockIsAvailable(path, staleMs)) {
        try {
          await rename(candidate, path);
          break;
        } catch (error) {
          if (!occupied.has(error.code)) throw error;
        }
      }
      if (Date.now() >= end) throw new Error(busyMessage);
      await delay(100);
    }
    try {
      return await action();
    } finally {
      try {
        const cur = JSON.parse(await readFile(join(path, 'owner.json'), 'utf8'));
        if (cur?.id === id && cur?.pid === process.pid) {
          await rename(path, candidate);
        }
      } catch {
        // Lock was reclaimed or missing; do not steal another process's lock
      }
    }
  } finally {
    await unlink(join(candidate, 'owner.json')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(candidate).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
