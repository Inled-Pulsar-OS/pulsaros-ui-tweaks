import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as BackgroundMenu from 'resource:///org/gnome/shell/ui/backgroundMenu.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as LookingGlass from 'resource:///org/gnome/shell/ui/lookingGlass.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as OSDWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';
import * as Panel from 'resource:///org/gnome/shell/ui/panel.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Search from 'resource:///org/gnome/shell/ui/search.js';
import * as SearchController from 'resource:///org/gnome/shell/ui/searchController.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';
import * as WindowMenu from 'resource:///org/gnome/shell/ui/windowMenu.js';
import * as WindowPreview from 'resource:///org/gnome/shell/ui/windowPreview.js';
import * as Workspace from 'resource:///org/gnome/shell/ui/workspace.js';
import * as WorkspaceSwitcherPopup from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';
import * as WorkspaceThumbnail from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as WorkspacesView from 'resource:///org/gnome/shell/ui/workspacesView.js';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {API} from './lib/API.js';
import {Manager} from './lib/Manager.js';
import * as modsList from './mods/modsList.js';
import {NotificationPositionManager} from './notif/notificationPosition.js';

export default class PulsarUITweaksExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        // 1. Initialize Just Perfection Core Manager
        const shellVersion = parseFloat(Config.PACKAGE_VERSION);
        const interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        this._jpAPI = new API(
            {
                Main,
                BackgroundMenu,
                OverviewControls,
                WorkspaceSwitcherPopup,
                SwitcherPopup,
                InterfaceSettings: interfaceSettings,
                Search,
                SearchController,
                WorkspaceThumbnail,
                WorkspacesView,
                Panel,
                PanelMenu,
                WindowPreview,
                Workspace,
                LookingGlass,
                MessageTray,
                OSDWindow,
                WindowMenu,
                AltTab,
                St,
                GLib,
                Clutter,
                Util,
                Meta,
                GObject,
            },
            shellVersion
        );

        this._jpManager = new Manager({
            API: this._jpAPI,
            Settings: this._settings,
        });
        this._jpManager.start();

        // 2. Initialize Notification Position Manager
        this._notifManager = new NotificationPositionManager(this.dir, this._settings);
        this._notifManager.start();

        // 3. Initialize GNOME UI Improvements Mods
        this._availableMods = modsList.get();
        this._activeMods = {};

        Object.keys(this._availableMods).forEach(name => {
            this._settings.connectObject(`changed::${name}`, () => {
                this._refreshMod(name);
            }, this);
            this._refreshMod(name);
        });

        // 4. Optional Icon Tinting / Style (Default, Dark, Clear, Tinted)
        this._ifaceSettings = interfaceSettings;
        this._tintedIcons = new Set();
        this._iconTintTimerId = 0;
        this._settings.connectObject('changed::icon-style', () => this._syncIconTint(), this);
        this._ifaceSettings.connectObject('changed::accent-color', () => this._syncIconTint(), this);
        Main.overview.connectObject('showing', () => this._syncIconTint(), this);
        this._syncIconTint();
        this._iconTintTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            if (this._settings && this._settings.get_string('icon-style') !== 'default')
                this._applyIconStyleToTree();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _refreshMod(name) {
        if (!this._availableMods || !this._availableMods[name]) return;

        let enabled = false;
        let modArg = false;
        const val = this._settings.get_value(name);
        if (val.get_type_string() === 's') {
            if (this._activeMods[name]) {
                this._activeMods[name].disable();
                delete this._activeMods[name];
            }
            modArg = this._settings.get_enum(name);
            enabled = true;
        } else {
            enabled = this._settings.get_boolean(name);
        }

        if (enabled) {
            if (this._activeMods[name]) return;
            try {
                const mod = new this._availableMods[name](modArg);
                mod.enable();
                this._activeMods[name] = mod;
            } catch (e) {
                console.error(`[Pulsar UI Tweaks] Error enabling mod ${name}:`, e);
            }
        } else if (this._activeMods[name]) {
            try {
                this._activeMods[name].disable();
            } catch (e) {
                console.error(`[Pulsar UI Tweaks] Error disabling mod ${name}:`, e);
            }
            delete this._activeMods[name];
        }
    }

    _accentHex(name) {
        switch (name) {
            case 'teal':   return '#30b0c7';
            case 'green':  return '#34c759';
            case 'yellow': return '#ffcc00';
            case 'orange': return '#ff9500';
            case 'red':    return '#ff3b30';
            case 'pink':   return '#ff2d55';
            case 'purple': return '#af52de';
            case 'slate':  return '#8e8e93';
            case 'blue':
            default:       return '#007aff';
        }
    }

    _syncIconTint() {
        const style = this._settings?.get_string('icon-style') ?? 'default';
        if (style === 'default') {
            this._clearIconTint();
            return;
        }
        this._applyIconStyleToTree();
    }

    _collectAppIcons(actor, out) {
        if (!actor) return;
        const name = actor.name ?? '';
        if (name === 'panel' || name === 'pulsaros-lockscreen')
            return;
        if (actor instanceof St.Icon) {
            const p1 = actor.get_parent();
            const p2 = p1?.get_parent();
            const p3 = p2?.get_parent();
            const sc = `${actor.style_class ?? ''} ${p1?.style_class ?? ''} ${p2?.style_class ?? ''} ${p3?.style_class ?? ''}`;
            const size = actor.icon_size || actor.width || 0;
            if (size >= 24 || sc.includes('app-well') || sc.includes('overview-icon') || sc.includes('dash') || sc.includes('desktop-icon')) {
                out.push(actor);
            }
        }
        for (const child of actor.get_children())
            this._collectAppIcons(child, out);
    }

    _parseHexColor(hex) {
        try {
            const clean = (hex || '#007aff').replace('#', '');
            if (clean.length === 6) {
                const r = parseInt(clean.slice(0, 2), 16);
                const g = parseInt(clean.slice(2, 4), 16);
                const b = parseInt(clean.slice(4, 6), 16);
                return [true, new Cogl.Color({red: r, green: g, blue: b, alpha: 255})];
            }
        } catch (e) {}
        try {
            return Cogl.Color.from_string(hex);
        } catch (e) {
            return [false, null];
        }
    }

    _applyIconStyleToTree() {
        if (!this._settings || !this._ifaceSettings) return;
        const style = this._settings.get_string('icon-style');
        if (style === 'default') {
            this._clearIconTint();
            return;
        }
        const hex = this._accentHex(this._ifaceSettings.get_string('accent-color'));
        const [ok, col] = this._parseHexColor(hex);
        const targets = [];
        for (const root of [Main.uiGroup])
            this._collectAppIcons(root, targets);

        for (const icon of targets) {
            try {
                icon.remove_effect_by_name('pulsaros-icon-tint');
                icon.remove_effect_by_name('pulsaros-icon-clear');
                icon.remove_effect_by_name('pulsaros-icon-dark');
                if (style === 'tinted' && ok && col) {
                    const eff = new Clutter.ColorizeEffect({tint: col});
                    icon.add_effect_with_name('pulsaros-icon-tint', eff);
                } else if (style === 'clear') {
                    const eff = new Clutter.DesaturateEffect({factor: 0.85});
                    icon.add_effect_with_name('pulsaros-icon-clear', eff);
                } else if (style === 'dark') {
                    const eff = new Clutter.BrightnessContrastEffect();
                    eff.set_brightness(-0.16);
                    eff.set_contrast(0.12);
                    icon.add_effect_with_name('pulsaros-icon-dark', eff);
                }
                this._tintedIcons.add(icon);
            } catch (e) {}
        }
    }

    _clearIconTint() {
        if (!this._tintedIcons) return;
        for (const icon of this._tintedIcons) {
            try {
                icon.remove_effect_by_name('pulsaros-icon-tint');
                icon.remove_effect_by_name('pulsaros-icon-clear');
                icon.remove_effect_by_name('pulsaros-icon-dark');
            } catch (e) {}
        }
        this._tintedIcons.clear();
    }

    disable() {
        if (this._iconTintTimerId) {
            GLib.source_remove(this._iconTintTimerId);
            this._iconTintTimerId = 0;
        }
        Main.overview.disconnectObject(this);
        this._ifaceSettings?.disconnectObject(this);
        this._clearIconTint();
        this._ifaceSettings = null;
        // Teardown UI Mods
        if (this._settings) {
            this._settings.disconnectObject(this);
        }
        if (this._activeMods) {
            for (const key in this._activeMods) {
                try {
                    this._activeMods[key].disable();
                } catch (e) {}
            }
            this._activeMods = null;
        }
        this._availableMods = null;

        // Teardown Notification Position Manager
        if (this._notifManager) {
            this._notifManager.stop();
            this._notifManager = null;
        }

        // Teardown Just Perfection Manager
        if (this._jpManager) {
            this._jpManager.stop();
            this._jpManager = null;
        }
        this._jpAPI = null;

        this._settings = null;
    }
}
