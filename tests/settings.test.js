/**
 * Unit Tests for Settings Model & Preferences (settingsModel.js).
 */

describe('Settings Model & Preferences', () => {
  beforeEach(async () => {
    await browser.storage.local.clear();
    await browser.storage.session.clear();
  });

  describe('Settings Instantiation', () => {
    it('should correctly set all settings properties', () => {
      const s = new Settings('dark', 'large', false, true);
      expect(s.theme).toBe('dark');
      expect(s.fontSize).toBe('large');
      expect(s.nextCode).toBe(false);
      expect(s.masterPasswordEnabled).toBe(true);
      expect(s.showServiceImages).toBe(true);
      expect(s.allowRemoteImages).toBe(false);
      expect(s.showAccountUrlButton).toBe(true);
      expect(s.lockMode).toBe("browser");
      expect(s.lockTimeoutMinutes).toBe(15);
    });
  });

  describe('createDefaultSettings()', () => {
    it('should save and return default settings with masterPasswordEnabled flag from storage', async () => {
      await browser.storage.local.set({ masterPasswordEnabled: false });

      const settings = await createDefaultSettings();
      expect(settings.theme).toBe('default');
      expect(settings.fontSize).toBe('medium');
      expect(settings.nextCode).toBe(true);
      expect(settings.masterPasswordEnabled).toBe(false);
      expect(settings.showServiceImages).toBe(true);
      expect(settings.allowRemoteImages).toBe(false);
      expect(settings.showAccountUrlButton).toBe(true);
      expect(settings.lockMode).toBe("browser");
      expect(settings.lockTimeoutMinutes).toBe(15);

      const stored = await browser.storage.local.get('settings');
      expect(stored.settings.theme).toBe('default');
    });
  });

  describe('Preference Getters', () => {
    it('should require explicit opt-in before loading remote images', async () => {
      expect(await isAllowRemoteImages()).toBe(false);

      await browser.storage.local.set({ settings: { allowRemoteImages: true } });
      expect(await isAllowRemoteImages()).toBe(true);

      await browser.storage.local.set({ settings: { showServiceImages: true } });
      expect(await isAllowRemoteImages()).toBe(false);
    });

    it('should default account URL copy control to visible', async () => {
      expect(await isShowAccountUrlButton()).toBe(true);

      await browser.storage.local.set({ settings: { theme: 'dark' } });
      expect(await isShowAccountUrlButton()).toBe(true);

      await browser.storage.local.set({
        settings: { showAccountUrlButton: false }
      });
      expect(await isShowAccountUrlButton()).toBe(false);
    });

    describe('isDarkMode()', () => {
      it('should return true for dark theme and false for light theme', async () => {
        await browser.storage.local.set({ settings: { theme: 'dark' } });
        expect(await isDarkMode()).toBe(true);

        await browser.storage.local.set({ settings: { theme: 'light' } });
        expect(await isDarkMode()).toBe(false);
      });
    });

    describe('isShowNextCode()', () => {
      it('should return stored nextCode preference or default to true', async () => {
        await browser.storage.local.set({ settings: { nextCode: false } });
        expect(await isShowNextCode()).toBe(false);

        await browser.storage.local.set({ settings: { nextCode: true } });
        expect(await isShowNextCode()).toBe(true);

        // Default when settings object is missing
        await browser.storage.local.clear();
        expect(await isShowNextCode()).toBe(true);
      });
    });

    describe('isShowServiceImages()', () => {
      it('should return stored preference or default to true for existing settings', async () => {
        await browser.storage.local.set({ settings: { showServiceImages: false } });
        expect(await isShowServiceImages()).toBe(false);

        await browser.storage.local.set({ settings: { showServiceImages: true } });
        expect(await isShowServiceImages()).toBe(true);

        await browser.storage.local.set({ settings: { theme: 'dark' } });
        expect(await isShowServiceImages()).toBe(true);
      });
    });

    describe('getFontSize()', () => {
      it('should return stored font size or default to "medium"', async () => {
        await browser.storage.local.set({ settings: { fontSize: 'small' } });
        expect(await getFontSize()).toBe('small');

        await browser.storage.local.clear();
        expect(await getFontSize()).toBe('medium');
      });
    });

    describe('Lock settings', () => {
      it('should default to browser-session locking behavior', async () => {
        expect(await getLockSettings()).toEqual({
          lockMode: 'browser',
          lockTimeoutMinutes: 15
        });
      });

      it('should read a configured timed lock', async () => {
        await browser.storage.local.set({
          settings: { lockMode: 'afterTime', lockTimeoutMinutes: 30 }
        });
        expect(await getLockSettings()).toEqual({
          lockMode: 'afterTime',
          lockTimeoutMinutes: 30
        });
      });

      it('should normalize invalid lock settings', async () => {
        await browser.storage.local.set({
          settings: { lockMode: 'unknown', lockTimeoutMinutes: 0 }
        });
        expect(await getLockSettings()).toEqual({
          lockMode: 'browser',
          lockTimeoutMinutes: 15
        });
      });
    });
  });
});