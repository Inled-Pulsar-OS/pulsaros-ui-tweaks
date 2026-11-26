import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Mod} from './mod.js';

class Spring {
    constructor(damping = 38, stiffness = 420, mass = 1, initial = 0) {
        this.damping = damping;
        this.stiffness = stiffness;
        this.mass = mass;
        this.value = initial;
        this.target = initial;
        this.velocity = 0;
    }

    set(target) {
        this.target = target;
    }

    update(dt) {
        const force = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
        const acceleration = force / this.mass;
        this.velocity += acceleration * dt;
        this.value += this.velocity * dt;
        return this.value;
    }
}

const ICONS = {
    default: {
        path: '/usr/share/icons/MacTahoe-dark/cursors_scalable/default/default.svg',
        hotspot: [5, 4],
    },
    pointer: {
        path: '/usr/share/icons/MacTahoe-dark/cursors_scalable/pointer/pointer.svg',
        hotspot: [13, 6.5],
    },
    text: {
        path: '/usr/share/icons/MacTahoe-dark/cursors_scalable/text/text.svg',
        hotspot: [16, 16],
    },
};

export default class extends Mod {
    enable() {
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._originalCursorTheme = this._interfaceSettings.get_string('cursor-theme');
        if (this._originalCursorTheme !== 'adwaita-invisible') {
            this._savedCursorTheme = this._originalCursorTheme;
        } else {
            this._savedCursorTheme = 'MacTahoe-dark';
        }

        this._interfaceSettings.set_string('cursor-theme', 'adwaita-invisible');

        this._cont = new Clutter.Actor({reactive: false});

        const currentSize = this._interfaceSettings.get_int('cursor-size') || 24;
        this._cursorActor = new St.Icon({
            icon_size: currentSize,
            fallback_icon_name: 'pointer',
        });

        this._currentShape = null;
        this._updateShape('default');

        this._sizeSignalId = this._interfaceSettings.connect('changed::cursor-size', () => {
            const sz = this._interfaceSettings.get_int('cursor-size') || 24;
            this._cursorActor.icon_size = sz;
        });

        this._cont.add_child(this._cursorActor);
        Shell.util_set_hidden_from_pick(this._cont, true);
        global.stage.add_child(this._cont);

        this._overviewShowingId = Main.overview.connect('showing', () => {
            global.stage.set_child_above_sibling(this._cont, null);
        });

        const [ptrX, ptrY] = global.get_pointer();
        this._cursorX = new Spring(38, 420, 1, ptrX);
        this._cursorY = new Spring(38, 420, 1, ptrY);

        this._tickTime = GLib.get_monotonic_time() / 1000;

        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            try {
                this._tick();
            } catch (e) {
                console.error('[SmoothCursor] tick error:', e);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _updateShape(shape) {
        if (this._currentShape === shape) return;
        this._currentShape = shape;

        const def = ICONS[shape] || ICONS.default;
        if (GLib.file_test(def.path, GLib.FileTest.EXISTS)) {
            this._cursorActor.gicon = Gio.icon_new_for_string(def.path);
        }
    }

    _detectCursorShape(ptrX, ptrY) {
        try {
            const actor = global.stage.get_actor_at_pos(Clutter.PickMode.ALL, ptrX, ptrY);
            if (actor) {
                if (actor instanceof Clutter.Text || actor instanceof St.Entry ||
                    actor.has_style_class_name?.('text') || actor.style_class?.includes('entry') ||
                    actor.style_class?.includes('selectable') || actor.style_class?.includes('editor')) {
                    return 'text';
                }
                if (actor instanceof St.Button || (actor.reactive && (actor.can_focus ||
                    actor.has_style_class_name?.('button') || actor.style_class?.includes('button') ||
                    actor.style_class?.includes('clickable') || actor.style_class?.includes('toggle')))) {
                    return 'pointer';
                }
            }
        } catch (e) {}
        return 'default';
    }

    _tick() {
        const currentTime = GLib.get_monotonic_time() / 1000;
        let dt = (currentTime - this._tickTime) / 1000.0;
        if (dt > 0.05) dt = 0.016;
        this._tickTime = currentTime;

        const [ptrX, ptrY] = global.get_pointer();

        this._cursorX.set(ptrX);
        this._cursorY.set(ptrY);

        const x = this._cursorX.update(dt);
        const y = this._cursorY.update(dt);

        const shape = this._detectCursorShape(ptrX, ptrY);
        this._updateShape(shape);

        const currentSize = this._cursorActor.icon_size || 24;
        const scale = currentSize / 32.0;
        const def = ICONS[this._currentShape] || ICONS.default;
        const hsX = def.hotspot[0] * scale;
        const hsY = def.hotspot[1] * scale;

        this._cont.set_position(Math.round(x - hsX), Math.round(y - hsY));
    }

    disable() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }

        if (this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = null;
        }

        if (this._sizeSignalId && this._interfaceSettings) {
            this._interfaceSettings.disconnect(this._sizeSignalId);
            this._sizeSignalId = 0;
        }

        try {
            const orig = this._savedCursorTheme || 'MacTahoe-dark';
            this._interfaceSettings?.set_string('cursor-theme', orig);
        } catch (e) {
            console.error('[SmoothCursor] Could not restore cursor theme:', e);
        }

        if (this._cont) {
            this._cont.destroy();
            this._cont = null;
        }
    }
}
