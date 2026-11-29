class Settings{
    theme;
    fontSize;
    nextCode;
    masterPasswordEnabled;
    showServiceImages;
    allowRemoteImages;
    showAccountUrlButton;
    lockMode;
    lockTimeoutMinutes;
    constructor(theme, fontSize, nextCode, masterPasswordEnabled, showServiceImages = true, allowRemoteImages = false, showAccountUrlButton = true, lockMode = "browser", lockTimeoutMinutes = 15){
        this.theme = theme;
        this.fontSize = fontSize;
        this.nextCode = nextCode;
        this.masterPasswordEnabled = masterPasswordEnabled;
        this.showServiceImages = showServiceImages;
        this.allowRemoteImages = allowRemoteImages;
        this.showAccountUrlButton = showAccountUrlButton;
        this.lockMode = lockMode;
        this.lockTimeoutMinutes = Number.isFinite(Number(lockTimeoutMinutes)) ? Math.max(1, Number(lockTimeoutMinutes)) : 15;
    }
}

/**
 * Creates and saves default settings
 * @returns DefaultSettings
 */
async function createDefaultSettings(){
    var result = await browser.storage.local.get("masterPasswordEnabled");

    var settings = new Settings(
        "default",
        "medium",
        true,
        result.masterPasswordEnabled,
        true,
        false,
        true,
        "browser",
        15,
    );

    await browser.storage.local.set({settings: settings});

    return settings;
}

async function isDarkMode(){
    var result = await browser.storage.local.get("settings");
    if(!result.settings || result.settings.theme === "default"){
        return window.matchMedia("(prefers-color-scheme: dark)").matches;
    };
    
    return (result.settings.theme === "dark") ? true : false;
}

async function isShowNextCode(){
    var result = await browser.storage.local.get("settings");
    if(!result.settings)
        return true;

    return result.settings.nextCode;
}

async function isShowServiceImages(){
    var result = await browser.storage.local.get("settings");
    return !result.settings || result.settings.showServiceImages !== false;
}

async function isAllowRemoteImages(){
    var result = await browser.storage.local.get("settings");
    return !!(result.settings && result.settings.allowRemoteImages === true);
}

async function isShowAccountUrlButton(){
    var result = await browser.storage.local.get("settings");
    return !result.settings || result.settings.showAccountUrlButton !== false;
}

async function getFontSize(){
    var result = await browser.storage.local.get("settings");
    if(!result.settings)
        return "medium";

    return result.settings.fontSize;
}

async function getLockSettings(){
    var result = await browser.storage.local.get("settings");
    var settings = result.settings || {};
    var lockMode = ["browser", "everyOpen", "afterTime", "afterInactivity"].includes(settings.lockMode)
        ? settings.lockMode
        : "browser";
    var lockTimeoutMinutes = Number(settings.lockTimeoutMinutes);
    if(!Number.isFinite(lockTimeoutMinutes) || lockTimeoutMinutes < 1){
        lockTimeoutMinutes = 15;
    }
    return { lockMode, lockTimeoutMinutes };
}