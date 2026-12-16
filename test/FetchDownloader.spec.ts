import fs from 'graceful-fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FetchDownloader } from '../src/FetchDownloader';

describe('FetchDownloader', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.resolve(os.tmpdir(), 'fetch-spec-'));
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    delete process.env.ELECTRON_GET_NO_PROGRESS;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('progress bar suppression', () => {
    it('should not schedule a progress bar timer when quiet: true', async () => {
      vi.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('mocked'));
      vi.useFakeTimers();

      const downloader = new FetchDownloader();
      const target = path.resolve(tmpDir, 'out.txt');

      await downloader.download(target, target, { quiet: true }).catch(() => {
        /* ignore */
      });

      expect(vi.getTimerCount()).toBe(0);
    });

    it('should not schedule a progress bar timer when ELECTRON_GET_NO_PROGRESS is set', async () => {
      process.env.ELECTRON_GET_NO_PROGRESS = '1';
      vi.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('mocked'));
      vi.useFakeTimers();

      const downloader = new FetchDownloader();
      const target = path.resolve(tmpDir, 'out.txt');

      await downloader.download(target, target).catch(() => {
        /* ignore */
      });

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('timer cleanup', () => {
    it('should clear the progress timer even when the download fails', async () => {
      vi.spyOn(fs.promises, 'mkdir').mockResolvedValue(undefined);
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('boom'));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      const downloader = new FetchDownloader();
      const target = path.resolve(tmpDir, 'out.txt');

      await expect(downloader.download(target, target)).rejects.toThrow('boom');

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('URL credentials', () => {
    let server: http.Server;
    let baseUrl: URL;
    let lastRequest: http.IncomingMessage | undefined;

    beforeEach(async () => {
      lastRequest = undefined;
      server = http.createServer((req, res) => {
        lastRequest = req;
        res.end('ok');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      baseUrl = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/dir/file.txt`);
    });

    afterEach(async () => {
      await new Promise((resolve) => server.close(resolve));
    });

    const withCredentials = (username: string, password: string): string => {
      const url = new URL(baseUrl);
      url.username = username;
      url.password = password;
      return url.toString();
    };

    const basic = (credentials: string): string =>
      `Basic ${Buffer.from(credentials).toString('base64')}`;

    it('should move credentials into an Authorization header', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const target = path.resolve(tmpDir, 'out.txt');

      await new FetchDownloader().download(withCredentials('user', 'token'), target, {
        quiet: true,
      });

      expect(lastRequest?.headers.authorization).toEqual(basic('user:token'));
      expect(lastRequest?.url).toEqual('/dir/file.txt');
      expect(fetchSpy.mock.calls[0][0]).toEqual(baseUrl.toString());
      expect(await fs.promises.readFile(target, 'utf8')).toEqual('ok');
    });

    it('should decode percent-encoded credentials', async () => {
      const target = path.resolve(tmpDir, 'out.txt');

      await new FetchDownloader().download(withCredentials('me@corp', 'p@ss:w/rd%25'), target, {
        quiet: true,
      });

      expect(lastRequest?.headers.authorization).toEqual(basic('me@corp:p@ss:w/rd%'));
    });

    it('should pass through credentials that are not valid percent-encoding', async () => {
      const target = path.resolve(tmpDir, 'out.txt');

      await new FetchDownloader().download(withCredentials('user', '100%'), target, {
        quiet: true,
      });

      expect(lastRequest?.headers.authorization).toEqual(basic('user:100%'));
    });

    it.each([
      ['a plain object', { 'X-Custom': 'value' }],
      ['a Headers instance', new Headers({ 'X-Custom': 'value' })],
      ['an array of tuples', [['X-Custom', 'value']] as [string, string][]],
    ])('should preserve caller-provided headers given as %s', async (_, headers) => {
      const target = path.resolve(tmpDir, 'out.txt');

      await new FetchDownloader().download(withCredentials('user', 'token'), target, {
        quiet: true,
        headers,
      });

      expect(lastRequest?.headers['x-custom']).toEqual('value');
      expect(lastRequest?.headers.authorization).toEqual(basic('user:token'));
    });

    it('should not override a caller-provided Authorization header', async () => {
      const target = path.resolve(tmpDir, 'out.txt');

      await new FetchDownloader().download(withCredentials('user', 'token'), target, {
        quiet: true,
        headers: { Authorization: 'Bearer abc' },
      });

      expect(lastRequest?.headers.authorization).toEqual('Bearer abc');
    });

    it('should leave URLs without credentials unchanged', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const target = path.resolve(tmpDir, 'out.txt');
      const headers = { 'X-Custom': 'value' };

      await new FetchDownloader().download(baseUrl.toString(), target, { quiet: true, headers });

      expect(fetchSpy).toHaveBeenCalledWith(baseUrl.toString(), { headers });
      expect(lastRequest?.headers.authorization).toBeUndefined();
    });
  });
});
