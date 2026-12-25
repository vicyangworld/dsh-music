/**
 * dsh-music — Client half (S1: 曲库 + 播放 + UI 骨架).
 *
 * Single self-contained browser artifact, registered through the Harness
 * module loader. No build step, no Harness Client package imports: React
 * comes from the browser module table; every color is a --dsw-alias-* theme
 * token so light/dark follow the host. Visible text goes through the Client
 * locale service (namespace `dshMusic`, zh + en).
 *
 * Surfaces (verified against ui-layout / ui-sidebar contracts):
 *   - sidebar.panellist : global "音乐" panel icon (owner props {size, active})
 *   - main (keyed)      : the music panel, key = 'music'
 *   - shell.overlay     : persistent mini player, mounted across navigation
 *
 * The audio engine is a singleton owned by apply() (NOT by any React
 * component), so playback survives main-panel switches; the mini player in
 * shell.overlay stays mounted and keeps controlling it.
 *
 * Host contract (agreed with 磐石, S1): same-origin HTTP routes under
 * /dsh-music — GET api/library, POST api/rescan, prefix audio/ (Range),
 * prefix cover/, GET api/events (SSE: library), GET api/library/version,
 * GET/POST api/settings. See bundle/host and docs for the Host half.
 */
window.__ModuleLoader__.load({
  id: '@vicyangorg/dsh-music',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useMemo, useRef, useCallback } = React;

    /* The mini player should sit above every panel/dialog of the DSH shell.
     * Portalling to <body> is the only reliable way to escape a host stacking
     * context; when react-dom is not in the module table we fall back to a
     * fixed, very high z-index node rendered in place. */
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch { ReactDOM = null; }
    function portalToBody(node) {
      if (!ReactDOM || typeof ReactDOM.createPortal !== 'function' || typeof document === 'undefined') return node;
      return ReactDOM.createPortal(node, document.body);
    }

    const NS = 'dshMusic';
    const PANEL_ID = 'music';

