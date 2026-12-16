import fs from 'graceful-fs';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  normalizeVersion,
  redactArtifactDetails,
  redactUrlCredentials,
  uname,
  withTempDirectory,
  getHostArch,
  ensureIsTruthyString,
  isOfficialDropped32BitDownload,
  isOfficialLinuxIA32Download,
  getEnv,
  setEnv,
  TempDirCleanUpMode,
} from '../src/utils';
import { ElectronPlatformArtifactDetailsWithDefaults } from '../src/types';

describe('utils', () => {
  describe('redactUrlCredentials()', () => {
    it('should mask credentials in a URL', () => {
      expect(redactUrlCredentials('https://user:token@mirror.example/dir/')).toEqual(
        'https://***@mirror.example/dir/',
      );
    });

    it('should leave URLs without credentials untouched', () => {
      expect(redactUrlCredentials('https://mirror.example/dir/')).toEqual(
        'https://mirror.example/dir/',
      );
      expect(redactUrlCredentials('not a url')).toEqual('not a url');
    });
  });

  describe('redactArtifactDetails()', () => {
    it('should mask credentials in mirror URLs without mutating the original', () => {
      const details = {
        artifactName: 'electron',
        version: 'v1.0.0',
        platform: 'linux',
        arch: 'x64',
        mirrorOptions: {
          mirror: 'https://user:token@mirror.example/',
          nightlyMirror: 'https://user:token@nightly.example/',
          customDir: 'dir',
        },
      } as ElectronPlatformArtifactDetailsWithDefaults;

      const redacted = redactArtifactDetails(details);
      expect(redacted.mirrorOptions).toEqual({
        mirror: 'https://***@mirror.example/',
        nightlyMirror: 'https://***@nightly.example/',
        customDir: 'dir',
      });
      expect(redacted.version).toEqual('v1.0.0');
      expect(details.mirrorOptions!.mirror).toEqual('https://user:token@mirror.example/');
      expect(details.mirrorOptions!.nightlyMirror).toEqual('https://user:token@nightly.example/');
    });

    it('should return details without mirror options unchanged', () => {
      const details = {
        artifactName: 'electron',
        version: 'v1.0.0',
        platform: 'linux',
        arch: 'x64',
      } as ElectronPlatformArtifactDetailsWithDefaults;
      expect(redactArtifactDetails(details)).toEqual(details);
    });
  });

  describe('normalizeVersion()', () => {
    it('should do nothing if the version starts with a v', () => {
      expect(normalizeVersion('v1.2.3')).toEqual('v1.2.3');
    });

    it('should auto prefix a version with a v if it does not already start with a v', () => {
      expect(normalizeVersion('3.2.1')).toEqual('v3.2.1');
    });
  });

  describe.skipIf(process.platform === 'win32')('uname()', () => {
    it('should return the correct arch for your system', () => {
      const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
      expect(uname()).toEqual(arch);
    });
  });

  describe('withTempDirectory()', () => {
    it('should generate a new and empty directory', async () => {
      await withTempDirectory(async (dir) => {
        expect(fs.existsSync(dir)).toEqual(true);
        expect(await fs.promises.readdir(dir)).toEqual([]);
      }, TempDirCleanUpMode.CLEAN);
    });

    it('should return the value the function returns', async () => {
      expect(await withTempDirectory(async () => 1234, TempDirCleanUpMode.CLEAN)).toEqual(1234);
    });

    it('should delete the directory when the function terminates', async () => {
      const mDir = await withTempDirectory(async (dir) => {
        return dir;
      }, TempDirCleanUpMode.CLEAN);
      expect(mDir).not.toBeUndefined();
      expect(fs.existsSync(mDir)).toEqual(false);
    });

    it('should delete the directory and reject correctly even if the function throws', async () => {
      let mDir: string | undefined;
      await expect(
        withTempDirectory(async (dir) => {
          mDir = dir;
          throw 'my error';
        }, TempDirCleanUpMode.CLEAN),
      ).rejects.toEqual('my error');
      expect(mDir).not.toBeUndefined();
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      expect(fs.existsSync(mDir!)).toEqual(false);
    });

    it('should not delete the directory if told to orphan the temp dir', async () => {
      const mDir = await withTempDirectory(async (dir) => {
        return dir;
      }, TempDirCleanUpMode.ORPHAN);
      expect(mDir).not.toBeUndefined();
      try {
        expect(fs.existsSync(mDir)).toEqual(true);
      } finally {
        await fs.promises.rm(mDir, { recursive: true, force: true });
      }
    });
  });

  describe('getHostArch()', () => {
    it('should return process.arch on x64', () => {
      vi.spyOn(process, 'arch', 'get').mockReturnValue('x64');
      expect(getHostArch()).toEqual('x64');
    });

    it('should return process.arch on ia32', () => {
      vi.spyOn(process, 'arch', 'get').mockReturnValue('ia32');
      expect(getHostArch()).toEqual('ia32');
    });

    it('should return process.arch on unknown arm', () => {
      vi.spyOn(process, 'arch', 'get').mockReturnValue('arm');
      vi.spyOn(process, 'config', 'get').mockReturnValue({
        ...process.config,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        variables: {} as any,
      });
      expect(getHostArch()).toEqual('armv7l');
    });

    it.skipIf(process.platform === 'win32')('should return uname on arm 6', () => {
      vi.spyOn(process, 'arch', 'get').mockReturnValue('arm');
      vi.spyOn(process, 'config', 'get').mockReturnValue({
        ...process.config,
        variables: {
          //@ts-expect-error - `arm_version` actually exists
          arm_version: '6',
        },
      });
      expect(getHostArch()).toEqual(uname());
    });

    it('should return armv7l on arm 7', () => {
      vi.spyOn(process, 'arch', 'get').mockReturnValue('arm');
      vi.spyOn(process, 'config', 'get').mockReturnValue({
        ...process.config,
        variables: {
          //@ts-expect-error - `arm_version` actually exists
          arm_version: '7',
        },
      });
      expect(getHostArch()).toEqual('armv7l');
    });
  });

  describe('ensureIsTruthyString()', () => {
    it('should not throw for a valid string', () => {
      expect(() => ensureIsTruthyString({ a: 'string' }, 'a')).not.toThrow();
    });

    it('should throw for an invalid string', () => {
      expect(() => ensureIsTruthyString({ a: 1234 }, 'a')).toThrow();
    });
  });

  describe('isOfficialLinuxIA32Download()', () => {
    it('should be true if an official linux/ia32 download with correct version specified', () => {
      expect(isOfficialLinuxIA32Download('linux', 'ia32', 'v4.0.0')).toEqual(true);
    });

    it('should be false if mirrorOptions specified', () => {
      expect(
        isOfficialLinuxIA32Download('linux', 'ia32', 'v4.0.0', { mirror: 'mymirror' }),
      ).toEqual(false);
    });

    it('should be false if too early version specified', () => {
      expect(isOfficialLinuxIA32Download('linux', 'ia32', 'v3.0.0')).toEqual(false);
    });

    it('should be false if wrong platform/arch specified', () => {
      expect(isOfficialLinuxIA32Download('win32', 'ia32', 'v4.0.0')).toEqual(false);
      expect(isOfficialLinuxIA32Download('linux', 'x64', 'v4.0.0')).toEqual(false);
    });
  });

  describe('isOfficialDropped32BitDownload()', () => {
    it('should be true for win32/ia32 from v44.0.0-alpha.4 onward', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0-alpha.4')).toEqual(true);
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0-beta.1')).toEqual(true);
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0')).toEqual(true);
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v45.1.2')).toEqual(true);
    });

    it('should be true for linux/armv7l from v44.0.0-alpha.4 onward', () => {
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v44.0.0-alpha.4')).toEqual(true);
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v44.0.0')).toEqual(true);
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v45.1.2')).toEqual(true);
    });

    it('should be false for the Electron 44 prereleases that still shipped 32-bit builds', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0-alpha.1')).toEqual(false);
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0-alpha.3')).toEqual(false);
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v44.0.0-alpha.3')).toEqual(false);
    });

    it('should be false for Electron 43 and earlier', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v43.0.0')).toEqual(false);
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v43.5.1')).toEqual(false);
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v43.5.1')).toEqual(false);
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v2.0.9')).toEqual(false);
    });

    it('should be true for nightlies from v45.0.0-nightly.20260714 onward', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v45.0.0-nightly.20260714')).toEqual(
        true,
      );
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v45.0.0-nightly.20260714')).toEqual(
        true,
      );
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v46.0.0-nightly.20270101')).toEqual(
        true,
      );
    });

    it('should be false for nightlies that still shipped 32-bit builds', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0-nightly.20260501')).toEqual(
        false,
      );
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'v45.0.0-nightly.20260713')).toEqual(
        false,
      );
      expect(isOfficialDropped32BitDownload('linux', 'armv7l', 'v45.0.0-nightly.20260713')).toEqual(
        false,
      );
    });

    it('should be false if mirrorOptions specified', () => {
      expect(
        isOfficialDropped32BitDownload('win32', 'ia32', 'v44.0.0', { mirror: 'mymirror' }),
      ).toEqual(false);
      expect(
        isOfficialDropped32BitDownload('linux', 'armv7l', 'v44.0.0', { mirror: 'mymirror' }),
      ).toEqual(false);
    });

    it('should be false for platform/arch combinations that were never dropped', () => {
      expect(isOfficialDropped32BitDownload('linux', 'ia32', 'v44.0.0')).toEqual(false);
      expect(isOfficialDropped32BitDownload('win32', 'armv7l', 'v44.0.0')).toEqual(false);
      expect(isOfficialDropped32BitDownload('win32', 'x64', 'v44.0.0')).toEqual(false);
      expect(isOfficialDropped32BitDownload('darwin', 'arm64', 'v44.0.0')).toEqual(false);
    });

    it('should be false for unparseable versions', () => {
      expect(isOfficialDropped32BitDownload('win32', 'ia32', 'vnot-a-version')).toEqual(false);
    });
  });

  describe('getEnv()', () => {
    const [prefix, envName] = ['TeSt_EnV_vAr_', 'eNv_Key'];
    const prefixEnvName = `${prefix}${envName}`;
    const [hasPrefixValue, noPrefixValue] = ['yes_prefix', 'no_prefix'];

    beforeAll(() => {
      process.env[prefixEnvName] = hasPrefixValue;
      process.env[envName] = noPrefixValue;
    });

    afterAll(() => {
      delete process.env[prefixEnvName];
      delete process.env[envName];
    });

    it('should return prefixed environment variable if prefixed variable found', () => {
      const env = getEnv(prefix);
      expect(env(envName)).toEqual(hasPrefixValue);
      expect(env(envName.toLowerCase())).toEqual(hasPrefixValue);
      expect(env(envName.toUpperCase())).toEqual(hasPrefixValue);
    });

    it('should return non-prefixed environment variable if no prefixed variable found', () => {
      expect(getEnv()(envName)).toEqual(noPrefixValue);
      expect(getEnv()(envName.toLowerCase())).toEqual(noPrefixValue);
      expect(getEnv()(envName.toUpperCase())).toEqual(noPrefixValue);
    });

    it('should return undefined if no match', () => {
      const randomStr = 'AAAAA_electron_';
      expect(getEnv()(randomStr)).toEqual(undefined);
      expect(getEnv()(randomStr.toLowerCase())).toEqual(undefined);
      expect(getEnv()(randomStr.toUpperCase())).toEqual(undefined);
    });
  });
});

describe('setEnv()', () => {
  it("doesn't set the environment variable if the value is undefined", () => {
    const [key, value] = ['Set_AAA_electron', undefined];
    setEnv(key, value);
    expect(process.env[key]).toEqual(void 0);
  });

  it('successfully sets the environment variable when the value is defined', () => {
    const [key, value] = ['Set_BBB_electron', 'Test'];
    setEnv(key, value);
    expect(process.env[key]).toEqual(value);
  });

  it('successfully sets the environment variable when the value is falsey', () => {
    const [key, value] = ['Set_AAA_electron', false];
    // @ts-expect-error - we want to ensure that the boolean gets converted to string accordingly
    setEnv(key, value);
    expect(process.env[key]).toEqual('false');
  });
});
