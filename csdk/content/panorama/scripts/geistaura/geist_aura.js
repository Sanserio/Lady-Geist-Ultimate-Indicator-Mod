"use strict";
// Geist Ult Aura (standalone): loaded by citadel_status_effect.vxml, the buff/debuff
// icon row that the game puts inside EVERY overhead health bar (vanilla or modded -
// we never touch unit_status_overlay_v2.vxml, so health-bar mods keep working).
// The script finds the health bar it lives in, attaches the aura layout
// (layout/geistaura/geist_aura_fx.vxml) to it behind everything else, and shows it
// when the bar belongs to Lady Geist and the game marks her ultimate as ready
// (.has_ultimate - the flag that shows the ult icon on her bar). Copies of the
// status-effect row that live in the normal HUD do nothing.
//
// NOTE: the game puts the unit classes (player, enemy, has_ultimate, ...) on
// ANCESTORS of the health bar's root - always use anc().
(function () {
    // ---- tunables ----
    var DEBUG = false;            // true: show the aura on EVERY hero + a text box with what the script sees
    var DIAG = false;             // true: outline the boxes around Geist's aura + print their sizes (build.ps1 -Diag)
    var BODY_M = 1.9;             // her height in metres, used to size the aura from her distance
    var VFOV_TAN = 0.563;         // tan(vertical fov / 2) at the default 90 horizontal fov
    var FALLBACK_H = 240;         // body height (px at 1080p) when the distance can't be read
    var MIN_H = 45, MAX_H = 700;
    var HEAD_GAP = 0.04;          // gap between the bottom of the bar and the top of her head (x body height)
    var REF_H = 300;              // body height the CSS was designed for
    var HEAD_LINE = 90;           // px from the top of the unscaled #GAAura panel to the top of her head
    var HEAD_FRAC = 0.535 + 0.17; // her head top, as a fraction of the world-panel box height (0.535 measured from the box
                                  // screenshot; +0.17 because the v2 outline's head landed that much too high in game)
    var BODY_FRAC = 0.973;        // her height, in world-panel box heights
    var POLL_HERO = 0.05, POLL_OTHER = 1.0;
    var ANC_DEPTH = 12;
    var HERO_KEYS = ["EntitySubclass", "EntityClass", "EntityClassVerbose", "hero_name", "hero", "subclass"];

    var ctx = $.GetContextPanel();
    var root = null;                        // the health bar's root panel (found below)
    var aura = null, dbg = null;
    var marginY = 0, diagDone = false, clip = null;
    var shown = false, h = FALLBACK_H, geistCache = 0, geistWhy = "", geistCheckAt = 0, now = 0, noclipDone = false;

    function ok(p) { try { return !!p && p.IsValid(); } catch (e) { return false; } }
    function has(p, c) { try { return !!p && p.BHasClass(c); } catch (e) { return false; } }
    function up(p) { try { return p ? p.GetParent() : null; } catch (e) { return null; } }
    function anc(c) {                       // class on this panel or any ancestor
        var p = root;
        for (var d = 0; p && d < ANC_DEPTH; d++) { if (has(p, c)) return true; p = up(p); }
        return false;
    }
    function attr(k) {                      // string attribute on this panel or any ancestor
        var p = root;
        for (var d = 0; p && d < ANC_DEPTH; d++) {
            var v = "";
            try { v = p.GetAttributeString(k, ""); } catch (e) { v = ""; }
            if (v) return v;
            p = up(p);
        }
        return "";
    }
    function probe(id) {
        var l = null;
        try { l = root.FindChildTraverse(id); } catch (e) { return ""; }
        if (!ok(l)) return "";
        var t;
        try { t = l.text; } catch (e) { return ""; }
        if (typeof t !== "string" || /^\s*\{[^{}]*\}\s*$/.test(t)) return "";
        return t;
    }

    function isHero() { return anc("player") || anc("CLASS_PLAYER"); }
    function isGeist() {
        var ids = probe("GAP_sub") + "|" + probe("GAP_cls") + "|" + probe("GAP_clsv") + "|" + probe("GAP_hero") + "|" + probe("GAP_heroid");
        if (/ghost|geist/i.test(ids)) { geistWhy = "dialogvar"; return true; }
        for (var i = 0; i < HERO_KEYS.length; i++) {
            if (/ghost|geist/i.test(attr(HERO_KEYS[i]))) { geistWhy = "attr:" + HERO_KEYS[i]; return true; }
        }
        var cls = ["hero_ghost", "ghost", "CLASS_HERO_GHOST", "CLASS_GHOST", "Hero_Ghost", "hero_geist"];
        for (var j = 0; j < cls.length; j++) if (anc(cls[j])) { geistWhy = "class:" + cls[j]; return true; }
        // bots are named after their hero ("Lady Geist")
        if (/geist/i.test(probe("name"))) { geistWhy = "botname"; return true; }
        geistWhy = "";
        return false;
    }
    function distanceM() {
        var raw = probe("GAP_dist_s") || probe("GAP_dist_d") || probe("GAP_dist2");
        var d = parseFloat(String(raw).replace(/<[^>]*>/g, "").replace(/[^0-9.]/g, ""));
        if (!(d > 0)) return 0;
        return d > 250 ? d / 39.37 : d;   // big numbers are engine units, small ones metres
    }
    function targetHeight() {
        var d = distanceM();
        if (d > 0) return Math.max(MIN_H, Math.min(MAX_H, (BODY_M * 540) / (d * VFOV_TAN)));
        if (anc("NameNear")) return 380;
        if (anc("NameFaded")) return 130;
        if (anc("NameFading")) return 200;
        return FALLBACK_H;
    }
    function noclip() {                     // our aura hangs below the bar; don't let any container clip it
        if (noclipDone) return;
        noclipDone = true;
        var p = root;
        for (var d = 0; p && d < ANC_DEPTH; d++) { try { p.style.overflow = "noclip"; } catch (e) {} p = up(p); }
    }
    // The health bar is a fixed-size panel that floats in the 3D world above her head
    // (Panel#panorama_world_panel). Nothing can be drawn outside it, but it scales with
    // distance like she does, so the aura is fitted to that box: her head top sits at
    // HEAD_FRAC of the box height and her full height is BODY_FRAC box heights (measured
    // in game, 2026-11-27). #GAClip covers the box and fades the aura out at its edges.
    function place() {
        var sc = 1, par = up(root);
        try { sc = root.actualuiscale_y || 1; } catch (e) {}
        var bw = 0, bh = 0, bx = 0, by = 0;
        try {
            if (ok(par) && par.actuallayoutheight > 0) {
                bw = par.actuallayoutwidth / sc; bh = par.actuallayoutheight / sc;
                bx = -root.actualxoffset / sc; by = -root.actualyoffset / sc;
            } else {
                bw = root.actuallayoutwidth / sc; bh = root.actuallayoutheight / sc;
            }
        } catch (e) {}
        if (!(bw > 0 && bh > 0)) return;
        try {
            clip.style.width = bw.toFixed(1) + "px";
            clip.style.height = bh.toFixed(1) + "px";
            clip.style.marginLeft = bx.toFixed(1) + "px";
            clip.style.marginTop = by.toFixed(1) + "px";
        } catch (e) {}
        h = BODY_FRAC * bh;
        var s = h / REF_H;
        var headTop = HEAD_FRAC * bh;                         // #GAClip layout px
        try {
            aura.style.uiScale = (s * 100).toFixed(1) + "%";
            var actualTop = aura.actualyoffset;               // screen px, relative to #GAClip
            if (aura.actuallayoutheight > 0 && isFinite(actualTop)) {
                var want = (headTop - HEAD_LINE * s) * sc;
                marginY += ((want - actualTop) / sc) * 0.7;
            } else {
                marginY = headTop - HEAD_LINE * s;
            }
            aura.style.marginTop = marginY.toFixed(1) + "px";
        } catch (e) {}
    }
    function diag() {                                        // one-off, goes to console.log when the game runs with -condebug
        if (diagDone) return;
        diagDone = true;
        try {
            var p = root, out = [];
            for (var d = 0; p && d < ANC_DEPTH; d++) {
                out.push((p.paneltype || "?") + "#" + (p.id || "") + " " + Math.round(p.actuallayoutwidth) + "x" + Math.round(p.actuallayoutheight) +
                    " @" + Math.round(p.actualxoffset) + "," + Math.round(p.actualyoffset));
                p = up(p);
            }
            $.Msg("[GeistAura] chain: " + out.join(" < "));
            $.Msg("[GeistAura] name=" + probe("name") + " why=" + geistWhy + " dist=" + probe("GAP_dist_s") + "/" + probe("GAP_dist_d") + "/" + probe("GAP_dist2") +
                " near=" + (anc("NameNear") ? 1 : 0) + " fading=" + (anc("NameFading") ? 1 : 0) + " faded=" + (anc("NameFaded") ? 1 : 0) +
                " h=" + Math.round(h) + " aura=" + Math.round(aura.actuallayoutwidth) + "x" + Math.round(aura.actuallayoutheight) + " @" + Math.round(aura.actualyoffset));
        } catch (e) {}
    }
    function setShown(on) {
        if (on === shown) return;
        shown = on;
        try {
            if (on) {
                noclip();
                aura.AddClass("GAVisible");
                aura.RemoveClass("GAFlashGo");
                $.Schedule(0.02, function () { if (shown && ok(aura)) { aura.AddClass("GAOn"); aura.AddClass("GAFlashGo"); } });
            } else {
                aura.RemoveClass("GAOn");
                $.Schedule(0.4, function () { if (!shown && ok(aura)) { aura.RemoveClass("GAVisible"); aura.RemoveClass("GAFlashGo"); } });
            }
        } catch (e) {}
    }
    // DIAG: outlines the health-bar panel (red), its parent (cyan) and the aura (yellow), and prints their
    // sizes on screen, so a screenshot shows which box is cutting the aura off.
    var diagLbl = null, diagAt = 0;
    function box(par, id, color) {
        try {
            if (par.FindChild && par.FindChild(id)) return;
            var b = $.CreatePanel("Panel", par, id);
            b.style.width = "100%"; b.style.height = "100%";
            b.style.border = "3px solid " + color;
            b.hittest = false;
        } catch (e) {}
    }
    function diagBoxes() {
        if (now < diagAt) return;
        diagAt = now + 0.5;
        try {
            box(root, "GADiagRoot", "#ff3030");
            var par = up(root);
            if (par) box(par, "GADiagParent", "#30ffff");
            aura.style.border = "3px solid #ffff30";
            if (!diagLbl) {
                diagLbl = $.CreatePanel("Label", root, "GADiagLabel");
                diagLbl.style.fontSize = "15px"; diagLbl.style.color = "#ffff60";
                diagLbl.style.backgroundColor = "#000000d0"; diagLbl.style.padding = "4px";
                diagLbl.style.horizontalAlign = "left"; diagLbl.style.verticalAlign = "top";
                diagLbl.style.marginTop = "150px"; diagLbl.style.width = "520px";
                diagLbl.style.zIndex = "100";
            }
            var p = root, out = [];
            for (var d = 0; p && d < 6; d++) {
                var ov = "";
                try { ov = p.style.overflow || ""; } catch (e) {}
                out.push(d + ": " + (p.paneltype || "?") + "#" + (p.id || "") + " " + Math.round(p.actuallayoutwidth) + "x" + Math.round(p.actuallayoutheight) +
                    " @" + Math.round(p.actualxoffset) + "," + Math.round(p.actualyoffset) + " sc=" + (Math.round((p.actualuiscale_y || 0) * 100) / 100) + " ov=" + ov);
                p = up(p);
            }
            diagLbl.text = out.join("\n") + "\naura " + Math.round(aura.actuallayoutwidth) + "x" + Math.round(aura.actuallayoutheight) +
                " @" + Math.round(aura.actualxoffset) + "," + Math.round(aura.actualyoffset) + " h=" + Math.round(h) + " mY=" + Math.round(marginY) +
                "\ndist=" + probe("GAP_dist_s") + "/" + probe("GAP_dist_d") + "/" + probe("GAP_dist2") + " near=" + (anc("NameNear") ? 1 : 0) +
                " fading=" + (anc("NameFading") ? 1 : 0) + " faded=" + (anc("NameFaded") ? 1 : 0);
        } catch (e) {}
    }
    function debugText() {
        try {
            if (!dbg) { dbg = $.CreatePanel("Label", root, "GADebug"); dbg.AddClass("GADebug"); }
            var a = [];
            for (var i = 0; i < HERO_KEYS.length; i++) { var v = attr(HERO_KEYS[i]); if (v) a.push(HERO_KEYS[i] + "=" + v); }
            dbg.text = "name=" + probe("name") + " | dv: " + probe("GAP_sub") + "/" + probe("GAP_cls") + "/" + probe("GAP_clsv") + "/" +
                probe("GAP_hero") + "/" + probe("GAP_heroid") + " | attr: " + a.join(",") +
                " | dist=" + probe("GAP_dist_s") + "/" + probe("GAP_dist_d") + "/" + probe("GAP_dist2") +
                " | ult=" + (anc("has_ultimate") ? 1 : 0) + " enemy=" + (anc("enemy") ? 1 : 0) + " near=" + (anc("NameNear") ? 1 : 0) +
                " | geist=" + geistCache + (geistWhy ? "(" + geistWhy + ")" : "") + " h=" + h.toFixed(0);
        } catch (e) {}
    }

    function tick() {
        if (!ok(root)) return;
        if (!ok(aura) || !ok(clip)) {
            try { aura = root.FindChildTraverse("GAAura"); clip = root.FindChildTraverse("GAClip"); } catch (e) {}
            if (!ok(aura) || !ok(clip)) { $.Schedule(POLL_OTHER, tick); return; }
        }
        var hero = false;
        try { hero = isHero(); } catch (e) {}
        if (!hero) {                           // troopers, camps, buildings, the hideout's props: check rarely
            setShown(false);
            $.Schedule(POLL_OTHER, tick);
            return;
        }
        $.Schedule(POLL_HERO, tick);
        try {
            now += POLL_HERO;
            if (now >= geistCheckAt) {         // the panel may be reused for another hero, so re-check now and then
                geistCache = isGeist() ? 1 : 0;
                geistCheckAt = now + 1.0;
            }
            var want = (geistCache === 1 && anc("has_ultimate")) || DEBUG;
            if (want) place();
            setShown(want);
            if (want && geistCache === 1 && now > 1.0) diag();
            if (DEBUG) debugText();
            if (DIAG && want && geistCache === 1) diagBoxes();
        } catch (e) {}
    }

    // ---- attach to the health bar this status-effect row lives in ----
    var FX_LAYOUT = "file://{resources}/layout/geistaura/geist_aura_fx.xml"   // same form the HP bars mod uses;
    var tries = 0;
    function findHealthBar() {
        var p = up(ctx);
        for (var d = 0; p && d < 4; d++) {
            var us = null;
            try { us = p.FindChild("UnitStatus"); } catch (e) {}
            if (ok(us)) return p;
            p = up(p);
        }
        return null;
    }
    function start() {
        if (!ok(ctx)) return;
        var hb = findHealthBar();
        if (!hb) {                          // not parented yet, or one of the HUD's own status rows
            if (++tries < 6) $.Schedule(0.5, start);
            return;
        }
        if (hb.GetAttributeInt("geistaura", 0)) return;     // already attached by another copy
        hb.SetAttributeInt("geistaura", 1);
        root = hb;
        try {
            var host = $.CreatePanel("Panel", hb, "GAHost");
            host.hittest = false;
            host.style.width = "100%"; host.style.height = "100%";
            host.style.horizontalAlign = "left"; host.style.verticalAlign = "top";
            host.style.overflow = "noclip"; host.style.zIndex = "-10";
            host.BLoadLayout(FX_LAYOUT, false, false);
            if (hb.GetChildCount() > 1) hb.MoveChildBefore(host, hb.GetChild(0));   // draw behind the bar
        } catch (e) { return; }
        tick();
    }
    start();
})();
