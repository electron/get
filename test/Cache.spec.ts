import fs from 'graceful-fs';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Cache } from '../src/Cache';

describe('Cache', () => {
  let cacheDir: string;
  let cache: Cache;

  const dummyUrl = 'dummy://dummypath';
  const sanitizedDummyUrl = 'a1f9d38d51b311ef8e4a0accc1c4d98b8b17b8b7469c5dc987b6f7ba9b6ff350';

  beforeEach(async () => {
    cacheDir = await fs.promises.mkdtemp(path.resolve(os.tmpdir(), 'electron-download-spec-'));
    cache = new Cache(cacheDir);
  });

  afterEach(() => fs.promises.rm(cacheDir, { recursive: true, force: true }));

  describe('getCacheDirectory()', () => {
    it('should produce a stable cache key for real-world download URLs', () => {
      // This hash is part of the on-disk cache layout. Changing it invalidates
      // every user's existing Electron cache, so any diff here must be
      // deliberate and called out.
      expect(
        Cache.getCacheDirectory(
          'https://github.com/electron/electron/releases/download/v2.0.9/electron-v2.0.9-darwin-x64.zip',
        ),
      ).toEqual('7658513ccebc15fd4c4dec9ff8cdef8eb586f7fe5bad56f08b218650df37b1b6');
    });

    it('should ignore credentials in the URL', () => {
      expect(
        Cache.getCacheDirectory('https://user:token1@mirror.example/v2.0.9/electron.zip'),
      ).toEqual(Cache.getCacheDirectory('https://user:token2@mirror.example/v2.0.9/electron.zip'));
      expect(
        Cache.getCacheDirectory('https://user:token1@mirror.example/v2.0.9/electron.zip'),
      ).toEqual(Cache.getCacheDirectory('https://mirror.example/v2.0.9/electron.zip'));
    });
  });

  describe('getCachePath()', () => {
    it('should strip the hash and query params off the url', async () => {
      const firstUrl = 'https://example.com?foo=1';
      const secondUrl = 'https://example.com?foo=2';
      const assetName = 'electron-v7.2.4-darwin-x64.zip-v7.2.4-darwin-x64.zip';

      expect(cache.getCachePath(firstUrl, assetName)).toEqual(
        cache.getCachePath(secondUrl, assetName),
      );
    });
  });

  describe('getPathForFileInCache()', () => {
    it('should return null for a file not in the cache', async () => {
      expect(cache.getPathForFileInCache(dummyUrl, 'test.txt')).toBeNull();
    });

    it('should return an absolute path for a file in the cache', async () => {
      const cacheFolder = path.resolve(cacheDir, sanitizedDummyUrl);
      await fs.promises.mkdir(cacheFolder, { recursive: true });
      const cachePath = path.resolve(cacheFolder, 'test.txt');
      await util.promisify(fs.writeFile)(cachePath, 'dummy data');
      expect(cache.getPathForFileInCache(dummyUrl, 'test.txt')).toEqual(cachePath);
    });
  });

  describe('putFileInCache()', () => {
    it('should throw an error if the provided file path does not exist', async () => {
      const fakePath = path.resolve(__dirname, 'fake.file');
      await expect(cache.putFileInCache(dummyUrl, fakePath, 'fake.file')).rejects.toHaveProperty(
        'message',
        expect.stringContaining(`ENOENT: no such file or directory, rename '${fakePath}'`),
      );
    });

    it('should delete the original file', async () => {
      const originalFolder = path.resolve(cacheDir, sanitizedDummyUrl);
      await fs.promises.mkdir(originalFolder, { recursive: true });
      const originalPath = path.resolve(originalFolder, 'original.txt');
      await util.promisify(fs.writeFile)(originalPath, 'dummy data');
      await cache.putFileInCache(dummyUrl, originalPath, 'test.txt');
      expect(fs.existsSync(originalPath)).toEqual(false);
    });

    it('should create a new file in the cache with exactly the same content', async () => {
      const originalFolder = path.resolve(cacheDir, sanitizedDummyUrl);
      await fs.promises.mkdir(originalFolder, { recursive: true });
      const originalPath = path.resolve(originalFolder, 'original.txt');
      await util.promisify(fs.writeFile)(originalPath, 'example content');
      const cachePath = await cache.putFileInCache(dummyUrl, originalPath, 'test.txt');
      expect(cachePath.startsWith(cacheDir)).toEqual(true);
      expect(await util.promisify(fs.readFile)(cachePath, 'utf8')).toEqual('example content');
    });

    it('should overwrite the file if it already exists in cache', async () => {
      const originalFolder = path.resolve(cacheDir, sanitizedDummyUrl);
      await fs.promises.mkdir(originalFolder, { recursive: true });
      const originalPath = path.resolve(cacheDir, 'original.txt');
      await util.promisify(fs.writeFile)(originalPath, 'example content');
      await util.promisify(fs.writeFile)(
        path.resolve(cacheDir, sanitizedDummyUrl, 'test.txt'),
        'bad content',
      );
      const cachePath = await cache.putFileInCache(dummyUrl, originalPath, 'test.txt');
      expect(cachePath.startsWith(cacheDir)).toEqual(true);
      expect(await util.promisify(fs.readFile)(cachePath, 'utf8')).toEqual('example content');
    });

    it('can handle cross-device cache paths', async () => {
      const error: NodeJS.ErrnoException = new Error('EXDEV: cross-device link not permitted');
      error.code = 'EXDEV';

      const spy = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(error);

      try {
        const originalFolder = path.resolve(cacheDir, sanitizedDummyUrl);
        await fs.promises.mkdir(originalFolder, { recursive: true });
        const originalPath = path.resolve(originalFolder, 'original.txt');
        await util.promisify(fs.writeFile)(originalPath, 'example content');
        const cachePath = await cache.putFileInCache(dummyUrl, originalPath, 'test.txt');
        expect(cachePath.startsWith(cacheDir)).toEqual(true);
        expect(await util.promisify(fs.readFile)(cachePath, 'utf8')).toEqual('example content');
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });
});
