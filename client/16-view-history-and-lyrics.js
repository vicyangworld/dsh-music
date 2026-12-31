    /* ================================================================
     * 11b-3. 「喜欢列表同步」区块（设置页）：三个平台各占一行（手风琴）。
     *        行头 = 图标 / 名称 / 状态；展开后是给新用户的分步引导（①②③）。
     *        连接成功即自动导入一次；结果只留一行主结论 + 异常项。
     * ================================================================ */
    function fmt(str, vars) {
      return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));
    }
    function devtoolsKeys() {
      return typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '') ? '⌘⌥I' : 'F12';
    }

    /* 分步引导：state = done（已完成）| active（进行中）| todo（还没轮到）| miss（没满足，可补救） */
    function Steps({ children }) { return h('ol', { className: 'dshm-steps' }, children); }
    function Step({ n, state, title, children }) {
      return h('li', { className: cx('dshm-step', 'dshm-step-' + state) },
        h('span', { className: 'dshm-step-n', 'aria-hidden': true }, state === 'done' ? h(IconCheck, { size: 12 }) : n),
        h('div', { className: 'dshm-step-body' },
          h('div', { className: 'dshm-step-title' }, title),
          children ? h('div', { className: 'dshm-step-content' }, children) : null));
    }

    /* 导入结果：一行主结论 + 下一步提示（导入只标 ♥，入库是独立动作——新用户最容易在这里断线）；移除 / 下架 / 跳过 👎 这类异常才单独出 chip */
    function ImportResult({ t, result, onViewLikes, onViewRemoved }) {
      if (!result || result.total == null) return null;
      /* 九期：「已取消喜欢未加回」单独一个 chip，有名单入口时它是按钮——同步先过取消喜欢名单这件事要让人看见、能点进去看 */
      const unlinked = Number(result.skippedRemoved) || 0;
      const extras = [
        ['importResRemoved', result.removed, 'dshm-sync-chip-warn', 'importResRemovedHint'],
        ['importResUnavailable', result.unavailable, '', null],
        ['importResDisliked', result.skippedDisliked, '', null],
      ].filter(([, v]) => v > 0);
      const removed = Array.isArray(result.removedItems) ? result.removedItems : [];
      return h('div', { className: 'dshm-imp-result', role: 'status' },
        h('div', { className: 'dshm-imp-summary' },
          h(IconCheck, { size: 14 }),
          h('span', null, fmt(t('importDoneLine'), { total: result.total, added: result.added || 0, existed: result.existed || 0 }))),
        h('p', { className: 'dshm-imp-hint' }, h(IconHeart, { size: 12, style: { verticalAlign: '-2px', marginRight: '4px', color: 'var(--dshm-love)' } }), t('importNextHint')),
        extras.length || unlinked > 0
          ? h('div', { className: 'dshm-sync-chips' }, [
              ...extras.map(([key, v, cls, hint]) => h('span', {
                key, className: cx('dshm-sync-chip', cls), title: hint ? t(hint) : undefined,
              }, t(key) + ' ' + v)),
              unlinked > 0
                ? (onViewRemoved
                  ? h('button', {
                      type: 'button', className: 'dshm-sync-chip dshm-sync-chip-warn dshm-sync-chip-btn', title: t('importResUnlinkedHint'),
                      onClick: onViewRemoved,
                    }, t('importResUnlinked') + ' ' + unlinked, h(IconChevronUp, { size: 11, style: { transform: 'rotate(90deg)' } }))
                  : h('span', { key: 'unlinked', className: 'dshm-sync-chip dshm-sync-chip-warn', title: t('importResUnlinkedHint') }, t('importResUnlinked') + ' ' + unlinked))
                : null,
            ])
          : null,
        removed.length
          ? h('div', { className: 'dshm-sync-detail' },
              removed.slice(0, 6).map((it, i) => h('div', { key: i }, '· ' + (it.artist || '') + ' - ' + (it.title || ''))),
              removed.length > 6 ? h('div', null, '… +' + (removed.length - 6)) : null)
          : null,
        onViewLikes
          ? h('button', { type: 'button', className: 'dshm-linkbtn', onClick: onViewLikes }, t('importViewLikes'),
              h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))
          : null);
    }

    /* 平台卡片：整卡是展开/收起按钮。lit = 已登录 / 已授权且同步过（品牌色 logo + 右上角绿勾，等于「点亮」）；
     * 没点亮只有灰 logo，正在取码 / 检测 / 同步中（busy）且没点亮时角标换成转圈。stateTone = ok | busy | off 只管状态文案颜色。
     * 展开后的正文不塞在卡里，而是接在卡片网格下面（见 LikedProviders），卡片位置不会跳 */
    function ProviderCard({ provider, icon, title, stateText, stateTone, lit, busy, expanded, onToggle }) {
      return h('div', { className: cx('dshm-prv', 'dshm-prv-' + provider, lit && 'dshm-prv-lit', expanded && 'dshm-prv-open'), 'data-provider': provider, role: 'listitem' },
        h('button', { type: 'button', className: 'dshm-prv-head', 'aria-expanded': expanded, title: title + ' · ' + stateText, onClick: onToggle },
          h('span', { className: 'dshm-prv-icon' }, h(icon, { size: 30 })),
          h('span', { className: 'dshm-prv-text' },
            h('span', { className: 'dshm-prv-name' }, title),
            h('span', { className: cx('dshm-prv-state', stateTone && 'dshm-prv-state-' + stateTone) },
              h('span', { className: 'dshm-prv-dot', 'aria-hidden': true }), stateText)),
          lit
            ? h('span', { className: 'dshm-prv-badge', 'aria-hidden': true },
                h('svg', { viewBox: '0 0 24 24', width: 11, height: 11, fill: 'none', stroke: 'currentColor', strokeWidth: 3.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
                  h('path', { d: 'M5 12.5l4.4 4.4L19 7' })))
            : busy
              ? h('span', { className: 'dshm-prv-badge dshm-prv-badge-busy', 'aria-hidden': true }, h(IconRefresh, { size: 12, className: 'dshm-spin' }))
              : null));
    }

    function LikedProviders({ t, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, firstRun, onViewLikes, onViewRemoved }) {
      /* useLikedSync 由宿主 hooks 注入；直接读取服务 store 作为兜底（独立渲染/测试场景） */
      const s = (useLikedSync ? useLikedSync((st) => st) : (likedSync && likedSync.source ? likedSync.source.getSnapshot() : {})) || {};
      const ss = sync ? (useSync ? useSync((st) => st) : sync.source.getSnapshot()) : { phase: 'idle' };
      /* 展开的行（null = 全部收起）；store 初值就是 'netease'，新用户一进来先看到扫码 */
      const tab = s.tab || null;
      const providers = s.providers || {};
      const ne = providers.netease || null;
      const qq = providers.qq || null;
      const neOn = !!(ne && ne.connected);
      const qqOn = !!(qq && qq.connected);
      const qs = providers.qishui || null;
      const qsOn = !!(qs && qs.connected);
      const enabled = !(s.loaded && !s.enabled);
      const spAvail = ss.available;
      const spAuth = ss.authorized;
      const spRunning = ss.phase === 'running';
      const toggle = (id) => likedSync.selectTab(tab === id ? null : id);

      /* 错误按归属平台分行展示；主机文案里的「缺 qm_keyst」换成给新用户的说法 */
      const errLine = (provider) => {
        if (!s.error || s.errorProvider !== provider) return null;
        const text = s.error === 'importCookieEmpty' ? t('importCookieEmpty')
          : /qm_keyst|qqmusic_key/.test(s.error) ? t('importQqNeedKey') : s.error;
        return h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), text);
      };
      const resOf = (provider) => (s.result && s.result.provider === provider ? s.result : null)
        || (s.syncing === provider ? null : (providers[provider] && providers[provider].lastResult) || null);
      const nameOf = (prov) => (prov && prov.account && (prov.account.nickname || prov.account.uid)) || '';
      const accountLine = (prov) => h('div', { className: 'dshm-imp-account' },
        h('span', { className: 'dshm-imp-ava', 'aria-hidden': true }, nameOf(prov).slice(0, 1) || '·'),
        h('span', { className: 'dshm-imp-nick' }, nameOf(prov)),
        prov && prov.knownCount != null ? h('span', { className: 'dshm-imp-time' }, fmt(t('importKnownLine'), { n: prov.knownCount })) : null,
        prov && prov.lastSyncAt ? h('span', { className: 'dshm-imp-time' }, fmt(t('importLastSyncLine'), { time: formatSyncTime(prov.lastSyncAt) })) : null);
      const syncActions = (provider, prov) => h('div', { className: 'dshm-imp-actions' },
        h('button', {
          type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
          disabled: !!s.syncing || !!(prov && prov.busy),
          onClick: () => likedSync.sync(provider),
        }, s.syncing === provider ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconHeart, { size: 13 }),
            s.syncing === provider ? t('importSyncing') : t('importSyncNow')),
        (provider === 'netease' || provider === 'qishui')
          ? h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.startQr(provider) }, t('importReQr'))
          : null,
        h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.disconnect(provider) }, t('importDisconnect')));
      const recheck = h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => sync.recheck() },
        h(IconRefresh, { size: 13 }), t('spRecheck'));

      /* 展开的平台处于扫码模式且未登录 → 自动取码（同一时刻只有一个二维码会话） */
      const qqQr = (s.qqMode || 'qr') === 'qr';
      const qrProvider = tab === 'netease' ? 'netease' : (tab === 'qishui' ? 'qishui' : (tab === 'qq' && qqQr ? 'qq' : null));
      const qrOn = qrProvider ? (qrProvider === 'netease' ? neOn : qrProvider === 'qishui' ? qsOn : qqOn) : true;
      useEffect(() => {
        /* 只有面板真的展开（open）且未登录才自动取码；折叠状态下 tab 仍可能是 netease，不能因此在后台拉码轮询 */
        if (!s.open || !enabled || !qrProvider || qrOn || s.qrPhase !== 'idle') return undefined;
        likedSync.autoStartQr(tab);
        return undefined;
      }, [enabled, qrProvider, qrOn, s.qrPhase]);

      /* ── 网易云：扫码 → 自动导入 ── */
      let neteaseBody;
      if (!enabled) {
        neteaseBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (neOn) {
        neteaseBody = h('div', { className: 'dshm-imp-logged' }, accountLine(ne), syncActions('netease', ne),
          h(ImportResult, { t, result: resOf('netease'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('netease'));
      } else {
        const neRes = resOf('netease');
        const neBusy = s.syncing === 'netease';
        neteaseBody = h(Steps, null,
          h(Step, { n: 1, state: neRes ? 'done' : 'active', title: t('importQrStep1') },
            h(QrBox, { t, s, provider: 'netease', likedSync, hint: t('importQrHint') })),
          h(Step, { n: 2, state: neRes ? 'done' : neBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importAutoNote')),
            errLine('netease')));
      }

      /* ── 汽水音乐（0.8.25）：汽水音乐 App 扫码 → 自动导入「我收藏的」（只读） ── */
      let qishuiBody;
      if (!enabled) {
        qishuiBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (qsOn) {
        qishuiBody = h('div', { className: 'dshm-imp-logged' }, accountLine(qs), syncActions('qishui', qs),
          h(ImportResult, { t, result: resOf('qishui'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('qishui'));
      } else {
        const qsRes = resOf('qishui');
        const qsBusy = s.syncing === 'qishui';
        qishuiBody = h(Steps, null,
          h(Step, { n: 1, state: qsRes ? 'done' : 'active', title: t('importQishuiQrStep1') },
            h(QrBox, { t, s, provider: 'qishui', likedSync, hint: t('importQishuiQrHint'), size: 252, stacked: true }),
            s.qr && s.qr.provider === 'qishui' && s.qr.unsigned ? h('p', { className: 'dshm-imp-hint dshm-imp-warn' }, t('importQishuiUnsignedNote')) : null),
          h(Step, { n: 2, state: qsRes ? 'done' : qsBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importQishuiQrNote')),
            h('p', { className: 'dshm-imp-hint' }, t('importAutoNote')),
            errLine('qishui')));
      }

      /* ── QQ 音乐：手机 QQ 扫码（默认）→ 自动导入；微信登录的账号改走 Cookie 三步 ── */
      let qqBody;
      if (!enabled) {
        qqBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (qqOn) {
        qqBody = h('div', { className: 'dshm-imp-logged' }, accountLine(qq), syncActions('qq', qq),
          h(ImportResult, { t, result: resOf('qq'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('qq'));
      } else if (qqQr) {
        const qqRes = resOf('qq');
        const qqBusy = s.syncing === 'qq';
        qqBody = h(Steps, null,
          h(Step, { n: 1, state: qqRes ? 'done' : 'active', title: t('importQqQrStep1') },
            h(QrBox, { t, s, provider: 'qq', likedSync, hint: t('importQqQrHint') }),
            h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, t('importQqBusyHint'))),
          h(Step, { n: 2, state: qqRes ? 'done' : qqBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importQqQrNote')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-linkbtn', onClick: () => likedSync.setQqMode('cookie'),
            }, t('importQqUseCookie'), h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))),
            errLine('qq')));
      } else {
        const onCookieInput = (e) => {
          const v = e.target.value;
          likedSync.setQqCookie(v);
          /* 粘贴即连接：像 Cookie 的内容（够长且含 =）直接发起，省掉一次「连接」 */
          if (v.trim().length > 20 && v.indexOf('=') > 0 && !s.connecting) likedSync.connectQq();
        };
        qqBody = h(Steps, null,
          h(Step, { n: 1, state: 'active', title: t('importQqStep1') },
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.openUrl('https://y.qq.com/'),
            }, t('importQqOpen'), h(IconExternal, { size: 12 }))),
            h('p', { className: 'dshm-imp-hint' }, t('importQqLoginHint'))),
          h(Step, { n: 2, state: s.copied ? 'done' : 'active', title: t('importQqStep2') },
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.copyCookieCommand(),
            }, s.copied ? h(IconCheck, { size: 13 }) : null, s.copied ? t('importQqCopied') : t('importQqCopy'))),
            h('p', { className: 'dshm-imp-hint' }, fmt(t('importQqStep2Hint'), { keys: devtoolsKeys() })),
            h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, fmt(t('importQqFallback'), { keys: devtoolsKeys() }))),
          h(Step, { n: 3, state: 'active', title: t('importQqStep3') },
            h('input', {
              className: 'dshm-imp-cookie', type: 'text', spellCheck: false, autoComplete: 'off', autoCapitalize: 'off',
              placeholder: t('importQqPlaceholder'), value: s.qqCookie, 'aria-label': t('importQqStep3'),
              onChange: onCookieInput,
            }),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              disabled: s.connecting || !s.qqCookie.trim(),
              onClick: () => likedSync.connectQq(),
            }, s.connecting ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconImport, { size: 13 }),
                s.connecting ? t('importConnecting') : t('importQqConnect'))),
            h('p', { className: 'dshm-imp-hint' }, t('importQqPrivacy')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-linkbtn', onClick: () => likedSync.setQqMode('qr'),
            }, t('importQqUseQr'), h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))),
            errLine('qq')));
      }

      /* ── Spotify 收藏（可选）：装 CLI → 授权 → 同步 ── */
      let spBody = null;
      if (sync) {
        const st1 = spAvail === true ? 'done' : spAvail === false ? 'miss' : 'active';
        const st2 = spAvail !== true ? 'todo' : spAuth === true ? 'done' : spAuth === false ? 'miss' : 'active';
        const st3 = spRunning ? 'active' : ss.result ? 'done' : spAvail === false ? 'todo' : 'active';
        /* 0.8.11 第一步说清楚「找到了什么 / 找过哪里、怎么装」：
         *  - 找到：命令行显示路径；脚本模式显示脚本 + 由哪个 python -I 运行（syncScriptPath 不需要执行位）
         *  - 没找到：安装指引（技能脚本链接到 PATH 或配 syncScriptPath）+ 主机实际搜过的目录（避免「装了却说没有」时无从排查） */
        const spFound = ss.found;
        const spFoundLine = spAvail !== true || !spFound ? null
          : (ss.mode === 'script' || spFound.script)
            ? fmt(t('spFoundScript'), { script: spFound.script, python: spFound.python })
            : fmt(t('spFoundCli'), { path: spFound.command });
        const spSearchedDirs = spAvail === false && ss.searched
          ? [...new Set([...(ss.searched.pathDirs || []), ...(ss.searched.binDirs || [])])].filter(Boolean)
          : [];
        const spSearchedLine = spSearchedDirs.length ? fmt(t('spSearched'), { dirs: spSearchedDirs.join(' · ') }) : null;
        /* 0.8.12 内置脚本：说明用的是插件自带的脚本 + 由哪个 python 跑；--check 探到缺工具就点名（比失败后再猜省事） */
        const spBundledLine = spAvail === true && ss.bundled
          ? fmt(t('spBundledScript'), { python: (spFound && spFound.python) || 'python3' }) : null;
        const spMissing = ss.bundled && ss.tools
          ? [['ytdlp', 'yt-dlp'], ['ffmpeg', 'ffmpeg'], ['ffprobe', 'ffprobe']].filter(([k]) => !ss.tools[k]).map(([, name]) => name)
          : [];
        const spToolsLine = spMissing.length ? fmt(t('spToolMissing'), { tools: spMissing.join(' / ') }) : null;
        /* 0.8.12 内置授权：脚本模式下没授权 → 一键授权（主机起 auth.py 走 PKCE，浏览器打开 Spotify 页面） */
        const spAuthState = ss.auth && ss.auth.state;
        const spCanAuthorize = spAvail === true && ss.mode === 'script' && spAuth !== true && spAuthState !== 'running';
        const spAuthBtn = spCanAuthorize ? h('div', { className: 'dshm-imp-actions' }, h('button', {
          type: 'button', className: cx('dshm-chipbtn', 'dshm-chipbtn-primary'),
          onClick: () => sync.authorize(),
        }, t('spAuthBtn'))) : null;
        const spAuthOpen = spAuthState === 'running' && ss.auth.url ? h('div', { className: 'dshm-imp-actions' },
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => { try { window.open(ss.auth.url, '_blank', 'noopener'); } catch { /* ignore */ } } }, t('spAuthOpen')),
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => sync.cancelAuthorize() }, t('spAuthCancel'))) : null;
        const spAuthError = spAuthState === 'error' && ss.auth.message ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, ss.auth.message) : null;
        spBody = h(Steps, null,
          h(Step, { n: 1, state: st1, title: t('spStep1') },
            h('p', { className: 'dshm-imp-hint' }, spAvail === true ? t('spStep1Ok') : t('spStep1Hint')),
            spFoundLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-path', title: spFound.script || spFound.command }, spFoundLine) : null,
            spBundledLine ? h('p', { className: 'dshm-imp-hint' }, spBundledLine) : null,
            spToolsLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, spToolsLine) : null,
            spAvail === true ? null : h('p', { className: 'dshm-imp-hint' }, t('spInstallGuide')),
            spSearchedLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-path', title: spSearchedDirs.join('\n') }, spSearchedLine) : null,
            spAvail === true ? null : recheck),
          h(Step, { n: 2, state: st2, title: t('spStep2') },
            h('p', { className: 'dshm-imp-hint' }, spAuth === true ? t('spStep2Ok') : spAuthState === 'running' ? t('spAuthWaiting') : spCanAuthorize ? t('spAuthHint') : t('spStep2Hint')),
            spAuthBtn, spAuthOpen, spAuthError,
            spAvail === true && !spCanAuthorize && spAuthState !== 'running' ? recheck : null),
          h(Step, { n: 3, state: st3, title: t('spStep3') },
            h('p', { className: 'dshm-imp-hint' }, t('spBody')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: cx('dshm-chipbtn', 'dshm-chipbtn-primary', spAvail === false && 'dshm-chipbtn-off'),
              disabled: spRunning || spAvail === false,
              onClick: () => sync.start(),
            }, h(IconRefresh, { size: 13, className: spRunning ? 'dshm-spin' : undefined }),
                spRunning ? t('syncing') : t('syncBtn'))),
            h(SyncPanel, { t, sync, useSync, bare: true })));
      }

      const neQrAlive = !!s.qr && s.qr.provider === 'netease' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const qqQrAlive = !!s.qr && s.qr.provider === 'qq' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const qsQrAlive = !!s.qr && s.qr.provider === 'qishui' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      /* 四家 + Apple 健康状态灯：登录有效(ok) / 扫码与待授权(busy) / 过期·异常·部分完整(warn) / 未连(off) */
      const provHealth = (id, prov, on, qrAlive, idleKey) => {
        if ((s.error && s.errorProvider === id) || (prov && prov.authExpired)) {
          return { text: t('prvHealthExpired'), tone: 'warn', lit: false, busy: false };
        }
        if (on) return { text: nameOf(prov), tone: 'ok', lit: true, busy: false };
        if (qrAlive) {
          const unsigned = id === 'qishui' && s.qr && s.qr.unsigned;
          return { text: unsigned ? t('prvHealthQishuiUnsigned') : t('importQrWaiting'), tone: unsigned ? 'warn' : 'busy', lit: false, busy: true };
        }
        return { text: t(idleKey), tone: 'off', lit: false, busy: false };
      };
      const neH = provHealth('netease', ne, neOn, neQrAlive, 'prvNeteaseHow');
      const qqH = provHealth('qq', qq, qqOn, qqQrAlive, qqQr ? 'prvQqHow' : 'prvQqHowCookie');
      const qsH = provHealth('qishui', qs, qsOn, qsQrAlive, 'prvQishuiHow');
      const spToolsBad = !!(ss.bundled && ss.tools && ['ytdlp', 'ffmpeg', 'ffprobe'].some((k) => !ss.tools[k]));
      const spLit = spAvail === true && spAuth !== false;
      const spState = spAvail === false ? t('spStateNoCli')
        : spAvail === true ? (spAuth === false ? t('spStateNoAuth') : t('spStateReady')) : t('spStateChecking');
      const spTone = spLit ? (spToolsBad || ss.error ? 'warn' : 'ok') : spAvail === false ? 'off' : 'busy';
      /* Apple Music 行的状态文案：同步中 / 接收中 / 已同步 n 首 / 快照不完整 / 未同步 */
      const ap = (useAppleSync ? useAppleSync((x) => x) : (appleSync && appleSync.source ? appleSync.source.getSnapshot() : {})) || {};
      const apSt = ap.status || {};
      const apFav = apSt.favorites || {};
      const apProg = ap.session && ap.session.progress ? ap.session.progress : null;
      const apLoaded = ((apProg && apProg.favorites && apProg.favorites.loaded) || 0) + ((apProg && apProg.playlists && apProg.playlists.loaded) || 0);
      const apBusy = !!apSt.busy || ap.syncing || ap.importing || !!ap.session;
      const apPartial = !!(apFav.lastSyncAt && apFav.complete === false && (apFav.lastError || apFav.lastResult || (apFav.knownCount || 0) > 0));
      const apState = apBusy ? (ap.session && apLoaded ? fmt(t('appleProgress'), { n: apLoaded, total: ((apProg.favorites && apProg.favorites.total) || 0) + ((apProg.playlists && apProg.playlists.total) || 0) }) : t('appleStateBusy'))
        : apPartial ? fmt(t('prvHealthPartial'), { n: apFav.knownCount || 0 })
        : apFav.lastSyncAt ? fmt(t('appleStateReady'), { n: apFav.knownCount || 0 })
        : t('appleStateNever');
      const apTone = apBusy ? 'busy' : apPartial ? 'warn' : apFav.lastSyncAt ? 'ok' : 'off';
      /* 三十一期：五个平台一排卡片（原色 logo = 点亮，灰 logo = 没登录），展开的那个正文接在网格下面、卡片位置不跳。 */
      const titles = { netease: t('importTabNetease'), qq: t('importTabQq'), qishui: t('importTabQishui'), spotify: 'Spotify', apple: t('importTabApple') };
      const cards = [
        h(ProviderCard, {
          provider: 'netease', icon: IconNetease, title: titles.netease, stateText: neH.text,
          stateTone: neH.tone, lit: neH.lit, busy: neH.busy,
          expanded: tab === 'netease', onToggle: () => toggle('netease'),
        }),
        h(ProviderCard, {
          provider: 'qq', icon: IconQQMusic, title: titles.qq, stateText: qqH.text,
          stateTone: qqH.tone, lit: qqH.lit, busy: qqH.busy,
          expanded: tab === 'qq', onToggle: () => toggle('qq'),
        }),
        /* 0.8.25：汽水音乐「我收藏的」——主机 likedSync 为 null 或旧版主机没这个 provider 时 providers.qishui 不存在，卡照样在（点了会提示未启用） */
        h(ProviderCard, {
          provider: 'qishui', icon: IconQishui, title: titles.qishui, stateText: qsH.text,
          stateTone: qsH.tone, lit: qsH.lit, busy: qsH.busy,
          expanded: tab === 'qishui', onToggle: () => toggle('qishui'),
        }),
        sync ? h(ProviderCard, {
          provider: 'spotify', icon: IconSpotifyLogo, title: 'Spotify', stateText: spState, /* Spotify 的 busy 文案有两种：检测中（available 未定，转圈）和待授权（available 已定，不转圈） */
          stateTone: spTone, lit: spLit, busy: spAvail == null,
          expanded: tab === 'spotify', onToggle: () => toggle('spotify'),
        }) : null,
        /* 十九期：Apple Music（网页脚本 / Music.app / 文件导入三合一；主机 config.appleMusic=false 时不出现） */
        appleSync ? h(ProviderCard, {
          provider: 'apple', icon: IconApple, title: titles.apple, stateText: apState,
          stateTone: apTone, lit: !!apFav.lastSyncAt, busy: apBusy,
          expanded: tab === 'apple', onToggle: () => toggle('apple'),
        }) : null,
      ].filter(Boolean);
      const bodies = {
        netease: neteaseBody, qq: qqBody, qishui: qishuiBody,
        spotify: sync ? spBody : null,
        apple: appleSync ? h(AppleProviderBody, { t, appleSync, useAppleSync, onViewLikes }) : null,
      };
      const openCard = cards.find((c) => c.props.expanded) || null;
      const openId = openCard ? openCard.props.provider : null;
      return h('div', { className: 'dshm-prv-wrap' },
        h('div', { className: 'dshm-prvs', role: 'list' }, cards),
        openId ? h('div', { className: 'dshm-prv-body', 'data-provider': openId, role: 'region', 'aria-label': titles[openId] }, bodies[openId]) : null);
    }

    /* ================================================================
     * 11c. History view (S3): plays, completion, skips
     * ================================================================ */
    function fmtDuration(sec, t) {
      const v = Math.max(0, Math.round(sec || 0));
      const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60);
      if (t) return hh > 0 ? fmt(t('durationHours'), { h: hh, m: mm }) : fmt(t('durationMins'), { m: mm });
      return hh > 0 ? hh + 'h ' + mm + 'm' : mm + 'm';
    }

    /* 本地日期键 + 人话标签：今天 / 昨天 / 4月17日（不再是 2026-4-17） */
    function dayKeyOf(ts) {
      const d = ts ? new Date(ts) : new Date();
      return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    }
    function fmtDay(ts) {
      const d = ts ? new Date(ts) : new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function dayLabel(ts, t) {
      const d = ts ? new Date(ts) : new Date();
      if (t) {
        if (dayKeyOf(d.getTime()) === dayKeyOf(Date.now())) return t('dayToday');
        const y = new Date(); y.setDate(y.getDate() - 1);
        if (dayKeyOf(d.getTime()) === dayKeyOf(y.getTime())) return t('dayYesterday');
      }
      const now = new Date();
      /* 中日文用「4月17日」；其他语言用 4/17 —— 只看当前文案是不是中文，而不是硬编码 */
      const zh = t && /[\u4e00-\u9fff]/.test(String(t('dayToday') || ''));
      const md = zh ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : (d.getMonth() + 1) + '/' + d.getDate();
      return d.getFullYear() === now.getFullYear() ? md : (zh ? d.getFullYear() + '年' + md : d.getFullYear() + '/' + md);
    }

    /* ================================================================
     * 11a-bis. 收听统计图表（历史页统计区的唯一形态；原「简洁」卡片形态与形态开关已删）
     * 数据来自 GET /dsh-music/api/history/stats?range=…（主机 chartStats）。四样东西全部手写，不引图表库：
     * 指标卡 / 面积图 / 矩形树图 / 榜单（条形 + sparkline + 名次变动）。
     * 规矩：本期只用品牌色和灰；悬停或键盘聚焦只更新本卡的读数行，不出浮动气泡；
     * 每张图带 role=img 和一句文字摘要；数字等宽；这一节没有动画（关掉动效不受影响）。
     * ================================================================ */
    const STAT_RANGES = ['7d', '30d', '90d', 'ytd', 'all'];
    const STAT_RANGE_KEYS = { '7d': 'statRange7d', '30d': 'statRange30d', '90d': 'statRange90d', ytd: 'statRangeYtd', all: 'statRangeAll' };

    /* 时间范围记在 dsh-music.prefs 里，不新增存储键；默认近 30 天 */
    function readStatRange() {
      const p = readPrefs();
      return STAT_RANGES.indexOf(p.statRange) >= 0 ? p.statRange : '30d';
    }
    const statInt = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    /* 「某天本地正午」的时间戳当这一天的记号：加减天数一律走 Date 构造器，夏令时那天也认得出是同一天 */
    const statNoon = (key) => { const p = key.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12).getTime(); };
    const statWeekday = (key) => (new Date(statNoon(key)).getDay() + 6) % 7; // 周一 = 0
    const statWeekList = (t, key) => String(t(key) || '').split(',');
    /* 环比：上一期不可比（或为 0）时给 null，界面画「—」 */
    function statDelta(cur, prev) {
      if (cur == null || prev == null || prev === 0) return null;
      return Math.round(((cur - prev) / prev) * 100);
    }
    /* 序列点数超过 maxPoints 时，从开头起每 ceil(N / maxPoints) 个并成一点求和 */
    function statBucket(values, maxPoints) {
      if (values.length <= maxPoints) return values.slice();
      const size = Math.ceil(values.length / maxPoints);
      const out = [];
      for (let i = 0; i < values.length; i += size) {
        let sum = 0;
        for (let j = i; j < Math.min(i + size, values.length); j++) sum += values[j];
        out.push(sum);
      }
      return out;
    }
    /* 纵轴上限：1 / 2 / 5 × 10ᵏ 里第一个不小于最大值的（最大值是 0 时给 1） */
    function niceMax(max) {
      if (!(max > 0)) return 1;
      const p = Math.pow(10, Math.floor(Math.log10(max)));
      for (const m of [1, 2, 5, 10]) { if (m * p >= max) return m * p; }
      return 10 * p;
    }
    /* 纵轴分几格刻度才是整数：依次试 4 / 5 / 2 格，都不行就只标顶端 */
    function axisParts(max) {
      for (const k of [4, 5, 2]) { if (Number.isInteger(max / k)) return k; }
      return 1;
    }
    /* 折线 → 三次贝塞尔路径：每段的两个控制点取水平三等分处、纵坐标用端点的。过渡圆润，且绝不会过冲到相邻两点之外 */
    function statLinePath(pts) {
      const r = (n) => Math.round(n * 100) / 100;
      let d = 'M' + r(pts[0][0]) + ',' + r(pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const dx = (pts[i][0] - pts[i - 1][0]) / 3;
        d += 'C' + r(pts[i - 1][0] + dx) + ',' + r(pts[i - 1][1]) + ' ' + r(pts[i][0] - dx) + ',' + r(pts[i][1]) + ' ' + r(pts[i][0]) + ',' + r(pts[i][1]);
      }
      return d;
    }
    /* squarified 矩形树图：把已按面积降序的 areas 铺满 w × h，返回同序的 [{ x, y, w, h }]（像素坐标，调用方自己取整） */
    function squarify(areas, w, h) {
      const total = areas.reduce((a, b) => a + b, 0);
      const scaled = areas.map((a) => (a / total) * w * h);
      const worst = (row, len) => { // 这一行铺进长为 len 的边之后，最差那块的长宽比
        const s = row.reduce((a, b) => a + b, 0);
        let ratio = 0;
        for (const a of row) ratio = Math.max(ratio, (len * len * a) / (s * s), (s * s) / (len * len * a));
        return ratio;
      };
      const out = [];
      let x = 0, y = 0, rw = w, rh = h, i = 0;
      while (i < scaled.length) {
        const vertical = rw >= rh; // 宽的不高 → 竖着摞。规则：一行铺满短边、厚度沿长边算，这样任何一块都放得下
        const len = vertical ? rh : rw;
        const row = [];
        let ratio = Infinity;
        while (i < scaled.length) {
          const next = worst(row.concat(scaled[i]), len);
          if (next > ratio) break;
          row.push(scaled[i]); ratio = next; i++;
        }
        const thick = row.reduce((a, b) => a + b, 0) / len;
        let off = 0;
        for (const a of row) {
          const size = a / thick;
          out.push(vertical ? { x, y: y + off, w: thick, h: size } : { x: x + off, y, w: size, h: thick });
          off += size;
        }
        if (vertical) { x += thick; rw -= thick; } else { y += thick; rh -= thick; }
      }
      return out;
    }
    /* 量容器宽度：图按真实宽度画（SVG 里有文字，不能靠 viewBox 缩放）。没有观察器或还没回调时先按兜底宽度画出来 */
    function useMeasure(fallback) {
      const ref = useRef(null);
      const [width, setWidth] = useState(fallback);
      useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const measure = () => { const w = el.clientWidth; if (w > 0) setWidth(w); };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
      }, []);
      return [ref, width];
    }
    /* 图上的游标：悬停 / 聚焦某一格时记下序号，← → ↑ ↓ 在格间走（cols = 一行几格），读数行跟着变 */
    function useStatCursor(count, cols) {
      const [cursor, setCursor] = useState(-1);
      const over = (i) => () => setCursor(i);
      const out = () => setCursor(-1);
      const onKey = (e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -(cols || 1), ArrowDown: cols || 1, Home: -count, End: count }[e.key];
        if (step === undefined) return;
        e.preventDefault();
        setCursor((cur) => Math.max(0, Math.min(count - 1, (cur < 0 ? 0 : cur) + step)));
      };
      return [cursor, setCursor, onKey, over, out];
    }
    /* 卡壳：图名（+ 副信息）、读数行（read 可以是一段文字，也可以是「色块 + 文字」）、右侧的控件（图例 / 页签 / 播放键） */
    function ChartCard({ title, sub, read, readTitle, head, children }) {
      return h('section', { className: 'dshm-st-card', 'aria-label': title },
        h('div', { className: 'dshm-st-card-head' },
          h('h3', { className: 'dshm-st-card-title' }, h('span', { className: 'dshm-st-card-name' }, title), sub ? h('span', { className: 'dshm-st-card-sub' }, sub) : null),
          read ? h('span', { className: 'dshm-st-read', 'aria-live': 'polite', title: readTitle || undefined }, read) : null,
          head || null),
        children);
    }
    /* 图例：一小段线（或一块色）+ 名字 */
    function StatLegend({ items }) {
      return h('span', { className: 'dshm-st-legend' }, (items || []).map((it) => h('span', { key: it.label, className: 'dshm-st-legend-item' },
        h('i', { className: cx('dshm-st-key', it.kind && 'dshm-st-key-' + it.kind) }), it.label)));
    }

    function StatToolbar({ t, range, onRange, onWeek, titles, onMemories }) {
      return h('div', { className: 'dshm-st-bar' },
        h('span', { className: 'dshm-st-bar-title' }, t('statTitle')),
        h('div', { className: 'dshm-st-bar-ctl' },
          titles && titles.length ? h(TitlesRow, { t, titles }) : null,
          onMemories ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-mem-jump', title: t('memCardOpen'), onClick: onMemories }, h(IconSparkles, { size: 12 }), ' ', t('memTitle')) : null,
          /* 周一「本周回声」：年鉴有正门（历史页顶上那行「册子」），这个每周一都能点；不落「看过」记录，周中不出 */
          onWeek ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-rpt-week', title: t('rptWeekChipTitle'), onClick: onWeek }, t('rptWeekChip')) : null,
          h(SettingSegmented, { ariaLabel: t('statRangeLabel'), value: range, onChange: onRange, options: STAT_RANGES.map((r) => ({ value: r, label: t(STAT_RANGE_KEYS[r]) })) })));
    }

    function KpiTiles({ t, data }) {
      const tot = data.totals || {};
      const base = data.baseTotals || tot;
      const prev = data.prevTotals || null;
      const streak = data.streak || {};
      const rate = (x) => (x && x.plays ? Math.round((x.listened / x.plays) * 100) : null);
      const pct = (a, b) => {
        const d = statDelta(a, b);
        return d === null ? { text: '—' } : { text: d === 0 ? t('statDeltaFlat') : (d > 0 ? '▲' : '▼') + Math.abs(d) + '%', trend: d > 0 ? 'up' : d < 0 ? 'down' : '' };
      };
      const points = () => {
        const a = rate(base), b = rate(prev), d = a === null || b === null ? null : a - b;
        return d === null ? { text: '—' } : { text: d === 0 ? t('statDeltaFlat') : fmt(t('statDeltaPp'), { n: d > 0 ? '+' + d : d < 0 ? '−' + Math.abs(d) : 0 }), trend: d > 0 ? 'up' : d < 0 ? 'down' : '' };
      };
      const listened = rate(tot);
      const tiles = [
        { key: 'plays', label: t('statPlays'), num: statInt(tot.plays), unit: t('playsUnit'), delta: pct(base.plays, prev && prev.plays) },
        { key: 'time', label: t('statSeconds'), text: fmtDuration(tot.seconds, t), delta: pct(base.seconds, prev && prev.seconds) },
        { key: 'songs', label: t('statSongs'), num: statInt(tot.songs), delta: pct(base.songs, prev && prev.songs) },
        { key: 'artists', label: t('statArtists'), num: statInt(tot.artists), delta: pct(base.artists, prev && prev.artists) },
        { key: 'listened', label: t('statListened'), num: listened === null ? '—' : String(listened), unit: listened === null ? '' : '%', delta: points() },
        { key: 'streak', label: t('statStreak'), num: statInt(streak.current), unit: t('statDayUnit'), delta: { text: fmt(t('statStreakLongest'), { n: statInt(streak.longest) }) } },
      ];
      return h('div', { className: 'dshm-st-kpis' }, tiles.map((x) => h('div', { key: x.key, className: 'dshm-st-kpi', title: x.delta.trend ? t('statDeltaHint') : undefined },
        h('span', { className: 'dshm-st-kpi-label' }, x.label),
        h('span', { className: 'dshm-st-kpi-value' }, x.text
          ? h('span', { className: 'dshm-st-kpi-text' }, x.text)
          : [h('span', { key: 'n', className: 'dshm-st-kpi-num' }, x.num), x.unit ? h('span', { key: 'u', className: 'dshm-st-kpi-unit' }, x.unit) : null]),
        h('span', { className: cx('dshm-st-kpi-delta', x.delta.trend && 'dshm-st-delta-' + x.delta.trend) }, x.delta.text))));
    }

    /* 四十二期（高粘玩法一期）：听歌头衔——主机 chartStats.titles 按窗口里的真实数据判出来的几枚（完整主义者 / 跳歌船长 /
     * 夜猫听众 / 漫游者 / 单曲循环党 / 连听不断），这里只负责翻译和排出；每枚带算它的那个数（如「听完率 92%」），不是空徽章。 */
    const TITLE_KEYS = { completist: 'titleCompletist', skipper: 'titleSkipper', owl: 'titleOwl', wanderer: 'titleWanderer', loyalist: 'titleLoyalist', marathon: 'titleMarathon' };
    function TitlesRow({ t, titles }) {
      const list = (titles || []).filter((x) => x && TITLE_KEYS[x.key]);
      if (!list.length) return null;
      return h('div', { className: 'dshm-st-titles', role: 'list', 'aria-label': t('statTitles') },
        h('span', { className: 'dshm-st-titles-label' }, t('statTitles')),
        list.map((x, i) => {
          const detail = fmt(t(TITLE_KEYS[x.key] + 'Detail'), { p: x.pct, n: x.days });
          return h('span', { key: i, role: 'listitem', className: 'dshm-st-title dshm-st-title-' + x.key, title: detail },
            h('i', { className: 'dshm-st-title-dot', 'aria-hidden': true }),
            t(TITLE_KEYS[x.key]),
            h('em', { className: 'dshm-st-title-detail' }, detail));
        }));
    }

    function AreaChart({ t, daily, prevDaily, todayKey }) {
      const [ref, width] = useMeasure(520);
      const days = daily.length;
      const size = days > 60 ? Math.ceil(days / 60) : 1; // 点数太多时每 size 天并成一点
      const cur = statBucket(daily.map((d) => d.plays || 0), 60);
      const prev = prevDaily && prevDaily.length === days ? statBucket(prevDaily.map((d) => d.plays || 0), 60) : null;
      const n = cur.length;
      const max = niceMax(Math.max(0, ...cur, ...(prev || [])));
      const parts = axisParts(max);
      const W = Math.max(220, width), H = 200, ml = 34, mr = 10, mt = 12, mb = 24; // 独占一行的主图，高一点
      const iw = W - ml - mr, ih = H - mt - mb;
      const x = (i) => ml + ((i + 0.5) * iw) / n;
      const y = (v) => mt + ih * (1 - v / max);
      const pts = cur.map((v, i) => [x(i), y(v)]);
      const prevPts = prev ? prev.map((v, i) => [x(i), y(v)]) : null;
      const sum = cur.reduce((a, b) => a + b, 0);
      const avg = n ? sum / n : 0;
      const firstOf = (i) => daily[i * size].date;
      const lastOf = (i) => daily[Math.min(days - 1, (i + 1) * size - 1)].date;
      const weekdays = statWeekList(t, 'statWeekdays');
      const dayLabel = (key) => key.slice(5) + ' ' + (weekdays[statWeekday(key)] || '');
      const [cursor, setCursor, onKey, , out] = useStatCursor(n, 1);
      const at = cursor >= 0 && cursor < n ? cursor : -1;
      const partial = n > 0 && lastOf(n - 1) === todayKey; // 最后一点含今天：还没过完
      const summary = n ? fmt(t('statAreaSummary'), { n: statInt(sum), a: statInt(avg) }) : t('statNoData'); // 给读屏的一句摘要，不跟着悬停变
      let read = summary;
      if (at >= 0) {
        const a = firstOf(at), b = lastOf(at);
        read = fmt(t('statReadDay'), { d: a === b ? dayLabel(a) : a.slice(5) + '–' + b.slice(5), n: statInt(cur[at]) });
        if (prev) read += ' · ' + fmt(t('statPrevPlays'), { n: statInt(prev[at]) });
        if (at === n - 1 && partial) read += ' · ' + t('statPartial');
      }
      const body = [];
      for (let k = 1; k <= parts; k++) {
        const yy = y((max * k) / parts);
        body.push(h('line', { key: 'g' + k, className: 'dshm-st-gridline', x1: ml, x2: W - mr, y1: yy, y2: yy }));
        body.push(h('text', { key: 't' + k, className: 'dshm-st-tick', x: ml - 6, y: yy + 3.5, textAnchor: 'end' }, statInt((max * k) / parts)));
      }
      const every = Math.max(1, Math.ceil(n / 8));
      for (let i = 0; i < n; i += every) body.push(h('text', { key: 'x' + i, className: 'dshm-st-tick', x: x(i), y: H - 6, textAnchor: 'middle' }, firstOf(i).slice(5)));
      body.push(h('line', { className: 'dshm-st-axis', x1: ml, x2: W - mr, y1: mt + ih, y2: mt + ih }));
      if (n > 0) {
        const line = statLinePath(pts);
        body.push(h('path', { className: 'dshm-st-area-fill', d: line + 'L' + x(n - 1) + ',' + (mt + ih) + 'L' + x(0) + ',' + (mt + ih) + 'Z' }));
        body.push(h('path', { className: 'dshm-st-area-line', d: line }));
      }
      if (prevPts && prevPts.length > 1) body.push(h('path', { className: 'dshm-st-area-prev', d: statLinePath(prevPts) }));
      if (n > 1) body.push(h('line', { className: 'dshm-st-avg', x1: ml, x2: W - mr, y1: y(avg), y2: y(avg) }));
      const open = at >= 0 ? at === n - 1 && partial : partial; // 今天那一点：没悬停时也常驻标出来
      const dotAt = at >= 0 ? at : n - 1;
      if (at >= 0) {
        body.push(h('line', { className: 'dshm-st-cross', x1: x(at), x2: x(at), y1: mt, y2: mt + ih }));
        if (prevPts) body.push(h('circle', { className: 'dshm-st-dot-prev', cx: x(at), cy: y(prev[at]), r: 2.6 }));
      }
      if (n > 0 && (open || at >= 0)) body.push(h('circle', { className: open ? 'dshm-st-dot-open' : 'dshm-st-dot', cx: x(dotAt), cy: y(cur[dotAt]), r: 3.4 }));
      const legend = [{ kind: 'cur', label: t('statKeyCur') }]; // 线样在图例里说，不往图上贴字：贴在哪都可能压到曲线
      if (prevPts) legend.push({ kind: 'prev', label: t('statKeyPrev') });
      if (n > 1) legend.push({ kind: 'avg', label: t('statKeyAvg') });
      return h(ChartCard, { title: t('statCardDaily'), read, head: h(StatLegend, { items: legend }) },
        h('svg', { ref, className: 'dshm-st-svg dshm-st-area', width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': summary, tabIndex: 0, onKeyDown: onKey, onMouseLeave: out },
          h('rect', { className: 'dshm-st-hit', x: 0, y: 0, width: W, height: H, onMouseMove: (e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (!n || !box.width) return;
            const px = ((e.clientX - box.left) / box.width) * W;
            setCursor(Math.max(0, Math.min(n - 1, Math.floor(((px - ml) / iw) * n))));
          } }),
          body));
    }

    function Treemap({ t, items, plays, coverOf, playable, onPick }) {
      const [ref, width] = useMeasure(520);
      const list = (items || []).filter((it) => (it.plays || 0) > 0);
      const total = list.reduce((a, it) => a + it.plays, 0);
      const rects = list.length && width > 0 ? squarify(list.map((it) => it.plays), width, 220) : [];
      const [cursor, , , over, out] = useStatCursor(list.length, 1);
      const readOf = (it) => fmt(t('statReadLeaf'), { t: it.title || t('untitled'), a: it.artist || '', n: statInt(it.plays), p: Math.round((it.plays / total) * 1000) / 10 });
      const summary = list.length ? fmt(t('statTreeSummary'), { n: list.length, p: plays ? Math.round((total / plays) * 100) : 0 }) : t('statNoData');
      return h(ChartCard, { title: t('statCardTreemap'), read: cursor >= 0 && list[cursor] ? readOf(list[cursor]) : summary },
        h('div', { ref, className: 'dshm-st-tree', role: 'group', 'aria-label': summary, onMouseLeave: out },
          rects.map((r, i) => {
            const it = list[i];
            const left = Math.round(r.x), top = Math.round(r.y);
            const w = Math.round(r.x + r.w) - left, hgt = Math.round(r.y + r.h) - top; // 取整到同一套边，块与块之间不留缝
            const cover = w >= 44 && hgt >= 44 ? coverOf(it.trackId) : null;
            return h('button', { key: i, type: 'button', className: cx('dshm-st-leaf', cover && 'dshm-st-leaf-cover'), disabled: !playable(it.trackId),
              title: readOf(it), 'aria-label': readOf(it), style: { left: left + 'px', top: top + 'px', width: w + 'px', height: hgt + 'px' },
              onMouseEnter: over(i), onFocus: over(i), onClick: () => onPick(it) },
              cover ? h('img', { src: imgUrl(cover), alt: '', loading: 'lazy', draggable: false }) : null,
              w >= 120 && hgt >= 64 // 大块：歌名 / 歌手 / 次数
                ? h('span', { className: 'dshm-st-leaf-txt' },
                  h('span', { className: 'dshm-st-leaf-name dshm-ellipsis' }, it.title || t('untitled')),
                  it.artist ? h('span', { className: 'dshm-st-leaf-sub dshm-ellipsis' }, it.artist) : null,
                  h('span', { className: 'dshm-st-leaf-sub' }, statInt(it.plays) + ' ' + t('playsUnit')))
                : !cover && w >= 64 && hgt >= 28 ? h('span', { className: 'dshm-st-leaf-txt dshm-st-leaf-txt-plain' }, h('span', { className: 'dshm-st-leaf-name dshm-ellipsis' }, it.title || t('untitled'))) : null); // 没封面的块：放得下就写歌名
          })));
    }

    function Sparkline({ values }) {
      const W = 84, H = 22;
      const v = Array.isArray(values) && values.length ? (values.length > 1 ? values : [values[0], values[0]]) : [0, 0];
      const max = Math.max(1, ...v);
      const pts = v.map((n, i) => [Math.round((1 + (i / (v.length - 1)) * (W - 2)) * 100) / 100, Math.round((H - 3 - (n / max) * (H - 6)) * 100) / 100]);
      const line = statLinePath(pts);
      return h('svg', { className: 'dshm-st-spark', viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, 'aria-hidden': true },
        h('path', { className: 'dshm-st-spark-area', d: line + 'L' + pts[pts.length - 1][0] + ',' + H + 'L' + pts[0][0] + ',' + H + 'Z' }),
        h('path', { className: 'dshm-st-spark-line', d: line }));
    }

    function RankList({ t, data, openArtistPage, artistImages, useArtistImages, coverOf, onPick, onAlbum, onPlayAll, canPlayAll }) {
      const [tab, setTab] = useState('songs');
      const items = tab === 'artists' ? data.topArtists || [] : tab === 'albums' ? data.topAlbums || [] : data.topSongs || [];
      const max = Math.max(1, ...items.map((it) => it.plays || 0));
      const moveKey = { new: 'statMoveNew', up: 'statMoveUp', down: 'statMoveDown' };
      const row = (it, i) => {
        const name = tab === 'artists' ? it.name || '' : tab === 'albums' ? it.album || t('statUnknownAlbum') : it.title || t('untitled');
        const sub = tab === 'artists' ? '' : it.artist || '';
        const act = tab === 'artists' ? () => openArtistPage(it.name || '') : tab === 'albums' ? () => onAlbum(it) : () => onPick(it);
        return h('div', { key: i, className: cx('dshm-top-row', 'dshm-st-rank-row'), role: 'button', tabIndex: 0, title: name + (sub ? ' · ' + sub : ''),
          style: { '--w': Math.max(4, Math.round(((it.plays || 0) / max) * 100)) + '%' }, onClick: act,
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } } },
          h('span', { className: cx('dshm-top-rank', i < 3 && 'dshm-top-rank-hi', i < 3 && 'dshm-top-rank-' + (i + 1)) }, String(i + 1)),
          h('span', { className: cx('dshm-st-move', it.move && 'dshm-st-move-' + it.move), 'aria-hidden': true, title: it.move && it.move !== 'new' ? t(moveKey[it.move]) : undefined },
            it.move === 'new' ? t('statMoveNew') : it.move === 'up' ? '▲' : it.move === 'down' ? '▼' : ''),
          tab === 'artists' ? h(ArtistAvatar, { name: it.name || '', size: 32, service: artistImages, useArtistImages }) : h(Thumb, { src: coverOf(it.trackId), size: 32 }),
          h('div', { className: 'dshm-top-info' },
            h('span', { className: 'dshm-top-name dshm-ellipsis' }, name),
            sub ? h('span', { className: 'dshm-top-sub dshm-ellipsis' }, sub) : null),
          h(Sparkline, { values: it.spark }),
          h('span', { className: 'dshm-count' }, statInt(it.plays || 0) + ' ' + t('playsUnit')));
      };
      return h(ChartCard, { title: t('statCardRank'),
        head: h('div', { className: 'dshm-st-card-ctl' },
          h(SettingSegmented, { ariaLabel: t('statRankLabel'), value: tab, onChange: (next) => setTab(next),
            options: [{ value: 'songs', label: t('statTabSongs') }, { value: 'artists', label: t('statTabArtists') }, { value: 'albums', label: t('statTabAlbums') }] }),
          tab === 'songs' ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-col-play', disabled: !canPlayAll, title: t('playList'), 'aria-label': t('playList'), onClick: onPlayAll }, h(IconPlay, { size: 13 })) : null) },
        items.length ? items.slice(0, 10).map(row) : h('div', { className: 'dshm-lyrics-hint' }, t('noSection')));
    }

    /* 图表形态的整块：指标卡 → 面积图（整行）→ 树图（整行）→ 榜单 → 口径行 */
    function StatsCharts({ t, chart, tracks, player, openArtistPage, artistImages, useArtistImages, onNotice, onRetry }) {
      const data = chart && chart.data;
      if (chart && chart.status === 'error') {
        return h('div', { className: 'dshm-st-note', role: 'status' },
          h('span', null, t('statChartError') + (chart.error ? '：' + chart.error : '')),
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: onRetry }, t('lyricsRetry')));
      }
      if (!data) return h('div', { className: 'dshm-lyrics-hint' }, t('historyLoading'));
      const tot = data.totals || {};
      const trackById = (id) => (id ? tracks.find((x) => x.id === id) || null : null);
      const coverOf = (id) => { const tr = trackById(id); return tr && tr.coverUrl ? tr.coverUrl : null; };
      const topTracks = []; // 榜单里还在曲库的歌，按名次排成队列
      for (const it of data.topSongs || []) { const tr = trackById(it.trackId); if (tr && !topTracks.some((x) => x.id === tr.id)) topTracks.push(tr); }
      const playFrom = (it) => {
        const tr = trackById(it && it.trackId);
        if (!tr) { onNotice(t('topUnplayable')); return; }
        const idx = topTracks.findIndex((x) => x.id === tr.id);
        player.playTracks(topTracks, idx >= 0 ? idx : 0);
      };
      const playAlbum = (it) => {
        const tr = trackById(it && it.trackId);
        if (!tr || !tr.album) return;
        const same = tracks.filter((x) => x.album === tr.album && x.artist === tr.artist);
        player.playTracks(same.length ? same : [tr], 0);
      };
      const emptyAll = data.firstTs == null;
      const empty = !(tot.plays > 0);
      return h('div', { className: 'dshm-st-charts' },
        empty ? h('div', { className: 'dshm-st-note' }, t(emptyAll ? 'statEmptyAll' : 'statNoData')) : null,
        h('div', { className: chart.loading ? 'dshm-st-stale' : undefined },
          h(KpiTiles, { t, data }),
          h(AreaChart, { t, daily: data.daily || [], prevDaily: data.prevTotals ? data.prevDaily : null, todayKey: data.to }),
          h(Treemap, { t, items: data.topSongs, plays: tot.plays, coverOf, playable: (id) => !!trackById(id), onPick: playFrom }),
          h(RankList, { t, data, openArtistPage, artistImages, useArtistImages, coverOf, onPick: playFrom, onAlbum: playAlbum,
            onPlayAll: () => player.playTracks(topTracks, 0), canPlayAll: topTracks.length > 0 })),
        h('p', { className: 'dshm-st-scope' }, fmt(t(emptyAll ? 'statScopeEmpty' : 'statScope'), { since: fmtDay(data.firstTs) })));
    }

    /* 四十二期（高粘玩法一期）：那年今日——历史页统计区下面一条「回响」带：N 年前 / 一个月前 / 半年前的今天听过的歌。
     * 数据来自 GET /dsh-music/api/history/memories（主机 memories()）；没有回响就整块不渲染。
     * 每组最多 3 首（主机已排好：先听完的）；还在曲库的能点着重听；组头一枚播放键把这天的歌一次排进去。 */
    function memoryLabelOf(t, g) {
      return g.kind === 'year'
        ? (g.ago === 1 ? t('memYearAgo1') : fmt(t('memYearsAgo'), { n: g.ago }))
        : (g.ago === 1 ? t('memMonthAgo1') : t('memHalfYearAgo'));
    }
    function buildMemoryCardData(t, g, tracks) {
      if (!g) return null;
      const trackOf = (it) => (it && it.trackId ? tracks.find((x) => x.id === it.trackId) || null : null);
      const coverOf = (it) => { const tr = trackOf(it); return (tr && tr.coverUrl) || (it && it.coverUrl) || null; };
      return {
        card: { kind: 'memories', label: memoryLabelOf(t, g), dateText: dayLabel(new Date(g.date + 'T12:00:00').getTime(), t), items: g.items || [], songs: g.songs || 0, plays: g.plays || 0 },
        meta: { year: String(g.date || '').slice(0, 4), date: g.date || '' },
        covers: (g.items || []).map(coverOf).filter(Boolean),
      };
    }

    function MemoriesBlock({ t, memories, tracks, player, onNotice, coverAccent }) {
      const [cardGroup, setCardGroup] = useState(null);
      const groups = (memories && Array.isArray(memories.groups)) ? memories.groups : [];
      if (!groups.length) return null;
      const trackOf = (it) => (it && it.trackId ? tracks.find((x) => x.id === it.trackId) || null : null);
      const labelOf = (g) => memoryLabelOf(t, g);
      const toneOf = (it) => { const p = Math.round((it.completion || 0) * 100); return p >= 80 ? t('memDone') : p >= 40 ? t('memMid') : t('memEarly'); };
      const play = (it) => {
        const tr = trackOf(it);
        if (!tr) { onNotice(t('topUnplayable')); return; }
        player.playTracks([tr], 0);
      };
      const replayGroup = (g) => {
        const list = g.items.map(trackOf).filter(Boolean);
        if (list.length) player.playTracks(list, 0);
      };
      const coverOf = (it) => { const tr = trackOf(it); return (tr && tr.coverUrl) || (it && it.coverUrl) || null; };
      const cardData = buildMemoryCardData(t, cardGroup, tracks);
      return h('section', { className: 'dshm-mem', 'aria-label': t('memTitle') },
        h('div', { className: 'dshm-mem-head' }, h(IconSparkles, { size: 13 }), h('span', { className: 'dshm-mem-title' }, t('memTitle'))),
        groups.map((g, i) => h('div', { key: i, className: 'dshm-mem-group', 'data-kind': g.kind },
          h('div', { className: 'dshm-mem-label' },
            h('span', null, labelOf(g), ' · ', dayLabel(new Date(g.date + 'T12:00:00').getTime(), t)),
            g.items.some((it) => trackOf(it))
              ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-col-play', title: t('memReplay'), 'aria-label': t('memReplay'), onClick: () => replayGroup(g) }, h(IconPlay, { size: 12 }))
              : null,
            h('button', { type: 'button', className: 'dshm-chipbtn dshm-mem-card-btn', title: t('memCardOpen'), 'aria-label': t('memCardOpen'), onClick: () => setCardGroup(g) }, h(IconImage, { size: 12 }))),
          h('ol', { className: 'dshm-mem-items' },
            g.items.map((it, j) => {
              const tr = trackOf(it);
              const cover = (tr && tr.coverUrl) || it.coverUrl || null;
              return h('li', { key: j, className: cx('dshm-mem-item', tr && 'dshm-mem-item-play') },
                tr
                  ? h('button', { type: 'button', className: 'dshm-mem-play', title: t('playTrack'), 'aria-label': t('playTrack') + ': ' + it.title, onClick: () => play(it) }, h(Thumb, { src: cover, size: 36 }))
                  : h(Thumb, { src: cover, size: 36 }),
                h('div', { className: 'dshm-mem-text' },
                  h('span', { className: 'dshm-mem-name dshm-ellipsis' }, it.title || t('untitled')),
                  h('span', { className: 'dshm-mem-sub dshm-ellipsis' },
                    (it.artist || t('unknownArtist')) + ' · ' + toneOf(it) + (it.plays > 1 ? ' · ' + fmt(t('memPlays'), { n: it.plays }) : ''))));
            }),
            g.songs > g.items.length ? h('li', { className: 'dshm-mem-more' }, fmt(t('memMore'), { n: g.songs - g.items.length })) : null))),
        cardData ? portalToBody(h(CardPreviewModal, { t, title: t('memCardTitle'), card: cardData.card, meta: cardData.meta, kind: 'memories', coverUrls: cardData.covers, coverAccent, onClose: () => setCardGroup(null) })) : null);
    }

    /* ================================================================
     * 11c. 耳朵年鉴（听歌报告 · 三版）：故事卡是一页用 HTML/CSS 排版的书页
     * 数据来自 GET /dsh-music/api/history/report（主机 buildReport，数字与图表页同一份 chartStats）；Host 只出数字，这里只翻译。
     * 一页 = <svg viewBox="0 0 1080 1350"><foreignObject> 里一段自带的 XHTML（内嵌 <style>、CSS 变量 inline）：
     *   · 预览：这串直接 innerHTML 进面板，SVG 自己缩放——排版永远按 1080×1350 算，真字体、真换行、真截断（line-clamp）；
     *   · 导出：同一串画成 <img> → canvas 2x——预览 = 导出，不写两套渲染。
     * 版式：底部对齐的一栏——「大数字 / 标题 → 一句话 → 读数条 → 口径脚注 → 页脚」，没有眉题，页码不印在卡上；
     *   强调色是用户自己的（封面取色 fitAccent ≥ 3:1），每页只落一处（大数字 / 峰值 / 印章）；
     *   皮肤 = 一组变量：年鉴跟主题令牌走（字体读 body 的 fontFamily，明暗自然跟），终端黑底绿字等宽。
     * 动效只在面板样式表里（类名钩子 .rpt-sign-char 等）：导出的那串没有 keyframes，落到纸上就是终态。 */
    const RPT_W = 1080, RPT_H = 1350 /* 默认 4:5 书页；支持 9:16（1080×1920）与 1:1（1080×1080）；导出按 2x 画到 canvas */
    const RPT_RATIOS = { '4:5': { w: 1080, h: 1350, label: 'rptRatio45' }, '9:16': { w: 1080, h: 1920, label: 'rptRatio916' }, '1:1': { w: 1080, h: 1080, label: 'rptRatio11' } };
    const RPT_SANS = `-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Helvetica Neue','Microsoft YaHei',sans-serif`;
    const RPT_MONO = `ui-monospace,'SF Mono',Menlo,Consolas,'PingFang SC',monospace`;
    const RPT_SERIF = `'Instrument Serif','Newsreader',Georgia,'Noto Serif SC','Songti SC','Noto Serif CJK SC','Source Han Serif SC',STSong,serif`;
    const cssVar = (name, fb) => { try { if (typeof document === 'undefined') return fb; const v = getComputedStyle(document.body || document.documentElement).getPropertyValue(name); return (v && v.trim()) || fb; } catch { return fb; } };
    const parseColor = (c) => {
      const s = String(c || '').trim();
      let m = /^#([0-9a-f]{3})$/i.exec(s);
      if (m) return m[1].split('').map((x) => parseInt(x + x, 16));
      m = /^#([0-9a-f]{6})$/i.exec(s);
      if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
      m = /^rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i.exec(s);
      return m ? [+m[1], +m[2], +m[3]] : null;
    };
    const lumOf = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const hslToRgb = (h, s, l) => { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)); };
    /* 强调色按底色校正亮度：和底色至少 3:1（大字 / 图形的标准）；底色亮就压暗、底色暗就提亮 */
    const fitAccent = (accent, bg) => {
      const m = /^hsl\((\d+)\s+([\d.]+)%\s+([\d.]+)%\)$/i.exec(String(accent || '')), bgRgb = parseColor(bg);
      if (!m || !bgRgb) return accent;
      const L = lumOf(bgRgb);
      let [h, s, l] = [+m[1], +m[2], +m[3]];
      for (let i = 0; i < 24; i++) {
        const c = lumOf(hslToRgb(h, s, l));
        if ((Math.max(c, L) + 0.05) / (Math.min(c, L) + 0.05) >= 3) break;
        l = Math.max(10, Math.min(90, l + (L > 0.3 ? -4 : 4)));
      }
      return `hsl(${h} ${s}% ${l}%)`;
    };
    /* 字体跟宿主走：读 body 的 fontFamily（DSH 的 UI 字体），读不到用系统栈；只读一次 */
    let rptUiFont = null;
    const rptFont = () => {
      if (rptUiFont) return rptUiFont;
      let f = '';
      try { if (typeof document !== 'undefined' && document.body) f = getComputedStyle(document.body).fontFamily || ''; } catch { f = ''; }
      return (rptUiFont = f && f.length <= 240 ? f : RPT_SANS);
    };
    /* Oura 暖纸/暖炭书页皮肤（保留封面 fitAccent≥3:1） */
    function rptPalette(skin, accent) {
      if (skin === 'terminal') return { bg: '#0b0e0d', ink: '#d6f5df', font: RPT_MONO, serif: RPT_MONO, accent: '#6fe39a', rgba: (a) => `rgba(214,245,223,${a})` };
      if (skin === 'spring') return { bg: '#7d1b18', ink: '#fdf3df', font: rptFont(), serif: RPT_SERIF, accent: '#f0bf62', rgba: (a) => `rgba(253,243,223,${a})` };
      const hostBg = parseColor(cssVar('--dsw-alias-bg-layer-1', '#f4f4f4'));
      const b = typeof document !== 'undefined' ? document.body : null;
      const isDark = !!(b && typeof b.hasAttribute === 'function' && b.hasAttribute('data-ds-dark-theme')) || (!!hostBg && lumOf(hostBg) < 0.3);
      const bg = isDark ? '#19191c' : '#f7f1e8';
      const ink = isDark ? '#f7f4ef' : '#1c1b1a';
      const rgb = isDark ? '247,244,239' : '28,27,26';
      const fallbackAccent = isDark ? '#ddaa61' : '#af751b';
      return { bg, ink, font: rptFont(), serif: RPT_SERIF, accent: fitAccent(accent, bg) || fallbackAccent, rgba: (a) => `rgba(${rgb},${a})` };
    }
    const escXml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
    const pad2 = (n) => String(n).padStart(2, '0');
    const clockOf = (ts) => { const d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
    const mdOf = (dateKey, t) => (/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '')) ? dayLabel(new Date(dateKey + 'T12:00:00').getTime(), t) : String(dateKey || ''));
    const RPT_FOOT = { cover: 'rptFootCover', hours: 'rptFootHours', bookends: 'rptFootBookends', artist: 'rptFootArtist', song: 'rptFootSong', rhythm: 'rptFootRhythm', dayslice: 'rptFootSlice', craziest: 'rptFootCraziest', reach: 'rptFootReach', streak: 'rptFootStreak', playlist: 'rptFootPlaylist', memories: 'memCardFoot', amber: 'amberCardFoot', mixtape: 'mixtapeCardFoot' };
    const rptSignVal = (row) => (row.threshold <= 1 ? Math.round(row.value * 100) + '%' : String(row.value));
    const rptSignName = (key, t) => t('rptSign_' + key);
    function reportFootnote(card, t, meta) {
      if (card.kind === 'sign') {
        const row = (card.table || []).find((r) => r.key === card.key) || card;
        return t('rptSignFootHow') + '；' + t('rptSignFoot_' + card.key) + ' · ' + fmt(t('rptSignYou'), { v: rptSignVal(row), t: rptSignVal({ value: row.threshold, threshold: 0 }) });
      }
      if (card.kind === 'amber') return t('amberCardFoot');
      if (card.kind === 'mixtape') return t('mixtapeCardFoot');
      return fmt(t(RPT_FOOT[card.kind] || ''), { from: meta.from, to: meta.to, n: statInt(meta.plays) });
    }
    const rptNum = (n, dec = 0) => (dec ? Number(n).toFixed(dec) : statInt(n));
    /* 书页自带的样式（随导出一起走）。这里是 XML 里的 <style>：不能出现 < 和 &；选择器全部 .dshm-rptk- 前缀，内联进面板也不碰别的 */
    const RPT_CSS = `.dshm-rptk{position:relative;display:flex;flex-direction:column;width:100%;height:100%;box-sizing:border-box;margin:0;padding:72px 84px 64px;background:var(--bg);color:var(--ink);font-family:var(--font);font-size:28px;line-height:1.4;text-align:left;overflow:hidden;box-shadow:inset 0 0 0 2px var(--rule)}
.dshm-rptk *{box-sizing:border-box}
.dshm-rptk p{margin:0}
.dshm-rptk-head{display:flex;justify-content:space-between;flex:none;font-size:23px;letter-spacing:.04em;color:var(--i2);font-variant-numeric:tabular-nums;padding-bottom:18px;border-bottom:1px solid var(--rule)}
.dshm-rptk-term .dshm-rptk-head{color:var(--a)}
.dshm-rptk-body{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end}
.dshm-rptk-big{display:flex;align-items:baseline;font-weight:600;letter-spacing:-.035em;line-height:.95;font-variant-numeric:tabular-nums}
.dshm-rptk-unit{font-size:56px;font-weight:500;letter-spacing:0;margin-left:18px;color:var(--i2)}
.dshm-rptk-say{font-size:40px;line-height:1.38;margin-top:32px;max-width:17em}
.dshm-rptk-sub{font-size:30px;line-height:1.45;color:var(--i2);margin-top:14px}
.dshm-rptk-accent{color:var(--a)}
.dshm-rptk-name{font-family:var(--serif);font-size:116px;font-weight:600;line-height:1.12;letter-spacing:-.015em;word-break:break-word;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.dshm-rptk-date{font-size:136px;font-weight:600;line-height:1;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.dshm-rptk-title{font-family:var(--serif);font-size:66px;font-weight:600;line-height:1.22;letter-spacing:-.01em;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dshm-rptk-artist{font-size:30px;color:var(--i2);margin-top:8px}
.dshm-rptk-time{font-size:30px;color:var(--a);font-variant-numeric:tabular-nums;margin-bottom:6px}
.dshm-rptk-fig{font-size:40px;font-weight:500;color:var(--a);font-variant-numeric:tabular-nums;margin-top:8px}
.dshm-rptk-gap{height:2px;background:var(--rule);margin:44px 0}
.dshm-rptk-verdict{font-size:32px;color:var(--a);margin-top:20px}
.dshm-rptk-strip{display:flex;gap:64px;flex:none;margin-top:56px;padding-top:28px;border-top:2px solid var(--rule)}
.dshm-rptk-strip div{display:flex;flex-direction:column;gap:2px}
.dshm-rptk-strip b{font-size:36px;font-weight:600;font-variant-numeric:tabular-nums}
.dshm-rptk-strip span{font-size:26px;color:var(--i2)}
.dshm-rptk-foot{flex:none;font-size:28px;line-height:1.5;color:var(--i2);margin-top:36px}
.dshm-rptk-brand{display:flex;justify-content:space-between;flex:none;margin-top:18px;padding-top:16px;border-top:2px solid var(--rule);font-size:20px;color:var(--i3)}
.dshm-rptk-cover{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}
.dshm-rptk-scrim{position:absolute;left:0;top:0;width:100%;height:100%;background:linear-gradient(180deg,rgba(0,0,0,0) 18%,rgba(0,0,0,.48) 54%,rgba(0,0,0,.9) 100%)}
.dshm-rptk-coverbody{position:relative;margin-top:auto;color:#fff;text-shadow:0 2px 14px rgba(0,0,0,.55)}
.dshm-rptk-year{font-size:300px;font-weight:700;line-height:.9;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
.dshm-rptk-kicker{font-size:40px;font-weight:600;margin-top:24px}
.dshm-rptk-since{font-size:28px;opacity:.82;margin-top:10px;font-variant-numeric:tabular-nums}
.dshm-rptk-mini{display:flex;gap:8px;margin-bottom:28px}
.dshm-rptk-mini img{display:block;width:72px;height:72px;border-radius:10px;object-fit:cover}
.dshm-rptk-brandimg{color:rgba(255,255,255,.62);border-top-color:rgba(255,255,255,.28)}
.dshm-rptk-flat .dshm-rptk-year{color:var(--a)}
.dshm-rptk-flat .dshm-rptk-coverbody{color:var(--ink)}
.dshm-rptk-flat .dshm-rptk-since{color:var(--i2);opacity:1}
.dshm-rptk-glyph{position:relative;height:760px;margin-left:-36px}
.dshm-rptk-signchar{display:block;font-family:var(--serif);font-weight:900;font-size:660px;line-height:1;letter-spacing:-.02em}
.dshm-rptk-seal{position:absolute;right:150px;bottom:70px;width:172px;height:172px;border:6px solid var(--a);border-radius:14px;color:var(--a);font-family:var(--serif);font-weight:700;font-size:98px;line-height:160px;text-align:center;transform:rotate(-7deg)}
.dshm-rptk-signname{font-size:52px;font-weight:600;margin-top:4px}
.dshm-rptk-ask{font-size:56px;font-weight:600;line-height:1.25;max-width:none;margin-top:0}
.dshm-rptk-opts{display:flex;flex-direction:column;margin-top:44px}
.dshm-rptk-opt{display:flex;align-items:center;gap:32px;height:124px;padding:0 8px;border:0;border-bottom:2px solid var(--rule);background:transparent;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.dshm-rptk-opt:hover{background:var(--i4)}
.dshm-rptk-n{font-size:26px;color:var(--a);font-variant-numeric:tabular-nums;min-width:40px}
.dshm-rptk-optname{font-size:44px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dshm-rptk-grid{display:grid;grid-template-columns:40px repeat(24,1fr);gap:5px;margin-top:8px}
.dshm-rptk-grid b{font-size:18px;font-weight:400;color:var(--i3);line-height:1;align-self:center;text-align:right;padding-right:8px}
.dshm-rptk-grid i{display:block;height:38px;background:var(--rule);border-radius:4px}
.dshm-rptk-grid i.on{background:var(--a)}
.dshm-rptk-ticks{display:grid;grid-template-columns:40px repeat(4,1fr);gap:5px;margin-top:14px;font-size:18px;color:var(--i3);font-variant-numeric:tabular-nums}
.dshm-rptk-bars{display:flex;align-items:flex-end;gap:6px;height:300px;margin-top:8px}
.dshm-rptk-bars i{flex:1;display:block;min-height:3px;background:var(--i4);border-radius:3px 3px 0 0}
.dshm-rptk-bars i.on{background:var(--a)}
.dshm-rptk-bticks{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:12px;font-size:18px;color:var(--i3);font-variant-numeric:tabular-nums}
.dshm-rptk-bar{height:10px;border-radius:5px;background:var(--rule);margin-top:40px;overflow:hidden}
.dshm-rptk-bar i{display:block;height:100%;border-radius:5px;background:var(--a)}
.dshm-rptk-rows{display:flex;flex-direction:column;margin-top:8px}
.dshm-rptk-row{display:flex;gap:28px;align-items:baseline;padding:14px 0;border-bottom:2px solid var(--rule)}
.dshm-rptk-row div{flex:1;min-width:0}
.dshm-rptk-rowtitle{font-size:34px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dshm-rptk-rowsub{font-size:24px;color:var(--i2);margin-top:2px}
.dshm-rptk-tall{padding:110px 88px 96px}
.dshm-rptk-tall .dshm-rptk-glyph{height:920px}
.dshm-rptk-tall .dshm-rptk-bars{height:360px}
.dshm-rptk-sq{padding:52px 76px 48px}
.dshm-rptk-sq .dshm-rptk-year{font-size:240px}
.dshm-rptk-sq .dshm-rptk-name{font-size:96px}
.dshm-rptk-sq .dshm-rptk-date{font-size:112px}
.dshm-rptk-sq .dshm-rptk-glyph{height:520px}
.dshm-rptk-sq .dshm-rptk-signchar{font-size:480px}
.dshm-rptk-sq .dshm-rptk-seal{bottom:40px;right:120px;width:144px;height:144px;font-size:80px;line-height:132px}
.dshm-rptk-sq .dshm-rptk-gap{margin:26px 0}
.dshm-rptk-sq .dshm-rptk-strip{margin-top:30px;padding-top:18px}
.dshm-rptk-sq .dshm-rptk-bars{height:210px}
.dshm-rptk-sq .dshm-rptk-opt{height:96px}
.dshm-rptk-sq .dshm-rptk-row{padding:9px 0}
.dshm-rptk-sq .dshm-rptk-grid i{height:30px}
.dshm-rptk-amber-quote{font-family:var(--serif);font-size:64px;font-weight:600;line-height:1.34;letter-spacing:-.01em;margin:0;word-break:break-word;display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden}
.dshm-rptk-amber-trans{font-size:31px;line-height:1.5;color:var(--i2);margin-top:22px}
.dshm-rptk-amber-note{font-size:30px;line-height:1.5;color:var(--a);margin-top:28px;padding-left:22px;border-left:4px solid var(--a)}
.dshm-rptk-amber-meta{display:flex;align-items:center;gap:24px;margin-top:44px}
.dshm-rptk-amber-meta img{width:84px;height:84px;border-radius:12px;object-fit:cover;flex:none}
.dshm-rptk-sq .dshm-rptk-amber-quote{font-size:52px;-webkit-line-clamp:4}
.dshm-rptk-tall .dshm-rptk-amber-quote{font-size:74px;-webkit-line-clamp:8}
.dshm-rptk-memglow{position:absolute;left:-12%;top:-10%;width:82%;height:56%;border-radius:50%;background:radial-gradient(circle,var(--a),transparent 70%);opacity:.16;pointer-events:none}
.dshm-rptk-k-memories .dshm-rptk-body{justify-content:center;gap:14px;position:relative;z-index:1}
.dshm-rptk-memhero{display:flex;align-items:flex-end;gap:22px;margin-bottom:20px}
.dshm-rptk-memlead{display:block;width:210px;height:210px;border-radius:20px;object-fit:cover;box-shadow:0 24px 56px rgba(0,0,0,.38),0 0 0 2px var(--rule);flex:none}
.dshm-rptk-sq .dshm-rptk-memlead{width:176px;height:176px;border-radius:16px}
.dshm-rptk-memside{display:flex;flex-direction:column;gap:10px;min-width:0}
.dshm-rptk-memthumbs{display:flex;gap:10px}
.dshm-rptk-memthumbs img{display:block;width:62px;height:62px;border-radius:10px;object-fit:cover;box-shadow:0 0 0 1px var(--rule)}
.dshm-rptk-k-memories .dshm-rptk-title{font-size:76px;font-weight:500;line-height:1.15}
.dshm-rptk-sq.dshm-rptk-k-memories .dshm-rptk-title{font-size:66px}
.dshm-rptk-spring{box-shadow:inset 0 0 0 2px rgba(240,191,98,.42),inset 0 0 0 12px rgba(240,191,98,.08);background-image:radial-gradient(75% 55% at 88% 8%,rgba(240,191,98,.16),transparent 68%),radial-gradient(70% 55% at 12% 94%,rgba(240,191,98,.12),transparent 70%)}`;

    /** 一页书。数字全部来自 card（主机）；文案全部走 t()；同一串既显示也导出。asking = 年度歌手的四选一（还没揭晓）。
     *  必须是合法 XML（导出走 <img>）：所有标签闭合、属性带引号、动态文本过 escXml。 */
    function cardHtml(card, { skin = 'almanac', ratio = '4:5', t, meta = {}, kind = 'year', guess = null, asking = false, accent = null, covers = [] } = {}) {
      const dim = RPT_RATIOS[ratio] || RPT_RATIOS['4:5'];
      const rCls = ratio === '1:1' ? ' dshm-rptk-sq' : ratio === '9:16' ? ' dshm-rptk-tall' : '';
      const p = rptPalette(skin, accent);
      const k = card.kind, week = kind === 'week', year = String(meta.year || '');
      const e = escXml;
      const vars = e(`--bg:${p.bg};--ink:${p.ink};--a:${p.accent};--i2:${p.rgba(.62)};--i3:${p.rgba(.45)};--i4:${p.rgba(.26)};--rule:${p.rgba(.14)};--font:${p.font};--serif:${p.serif}`);
      const quoted = (s) => (/[\u4e00-\u9fff]/.test(String(t('rptTitle') || '')) ? '《' : '“') + s + (/[\u4e00-\u9fff]/.test(String(t('rptTitle') || '')) ? '》' : '”');
      const num = (n, dec, suffix) => `data-rpt-count="${n}" data-rpt-dec="${dec}" data-rpt-suffix="${e(suffix)}"`; /* 数字滚动的钩子 */
      const big = (n, { size = 360, unit = '', dec = 0, suffix = '', anim = true } = {}) => `<div class="dshm-rptk-big" style="font-size:${size}px"><span${anim ? ' ' + num(n, dec, suffix) : ''}>${e(rptNum(n, dec) + suffix)}</span>${unit ? `<span class="dshm-rptk-unit">${e(unit)}</span>` : ''}</div>`;
      const say = (s, cls = 'dshm-rptk-say') => (s ? `<p class="${cls}">${e(s)}</p>` : '');
      const entry = (s, lead = '') => (s ? `<div class="dshm-rptk-entry">${lead ? `<div class="dshm-rptk-time">${e(lead)}</div>` : ''}<div class="dshm-rptk-title">${e(quoted(s.title))}</div><div class="dshm-rptk-artist">${e(s.artist)}</div></div>` : '');
      const ticks = '<span>00</span><span>06</span><span>12</span><span>18</span>';
      let body = '', strip = '', cls = '', head = true, foot = true;
      if (k === 'cover') {
        /* 封面 = 一张满版的封面 + 压暗 + 大年份；取不到封面就是纸色的平装（年份用强调色）。其余三张缩成小图摆在年份上面 */
        const u = covers && covers[0], rest = (covers || []).slice(1, 4);
        head = false; cls = u ? '' : ' dshm-rptk-flat';
        body = `${u ? `<img class="dshm-rptk-cover" src="${u}" alt=""/>` : ''}${u ? '<div class="dshm-rptk-scrim"></div>' : ''}<div class="dshm-rptk-coverbody">${rest.map((x) => `<img src="${x}" alt=""/>`).join('') ? `<div class="dshm-rptk-mini">${rest.map((x) => `<img src="${x}" alt=""/>`).join('')}</div>` : ''}<div class="dshm-rptk-year">${e(year)}</div><div class="dshm-rptk-kicker">${e(t(week ? 'rptTitleWeek' : 'rptTitle'))}</div><div class="dshm-rptk-since">${e(fmt(t('rptSince'), { since: mdOf(meta.since, t) }) + '，' + statInt(meta.plays) + ' ' + t('rptPlaysUnit'))}</div></div>`;
      } else if (k === 'hours') {
        body = big(card.hours, { unit: t('rptHoursUnit') }) + say(fmt(t('rptHoursHook'), { d: card.daysEquiv }));
        strip = [[statInt(meta.plays), t('statPlays')], [String(meta.days), t('rptDaysLabel')], [statInt(meta.activeDays), t('rptActiveLabel')]];
      } else if (k === 'bookends') {
        const same = !!(card.first && card.last && card.first.title === card.last.title);
        const gap = !same && card.first && card.last && card.first.startedAt != null && card.last.startedAt != null ? Math.max(0, Math.round((card.last.startedAt - card.first.startedAt) / 86400000)) : 0;
        body = entry(card.first, card.first && card.first.startedAt != null ? clockOf(card.first.startedAt) : '') + (same ? '' : '<div class="dshm-rptk-gap"></div>' + entry(card.last, card.last && card.last.startedAt != null ? clockOf(card.last.startedAt) : '')) + say(same ? t('rptBookendsSame') : fmt(t('rptBookendsHook'), { d: gap }));
      } else if (k === 'artist' && asking) {
        /* 先猜后揭：这一页就是问题——四个候选像选票一样排成四行；点候选由舞台的 data-pick 委托接 */
        body = `<p class="dshm-rptk-ask">${e(fmt(t('rptGuessTitle'), { year: meta.year }))}</p><div class="dshm-rptk-opts">${(card.candidates || []).map((name, i) => `<button type="button" class="dshm-rptk-opt" data-pick="${e(name)}"><span class="dshm-rptk-n">${i + 1}</span><span class="dshm-rptk-optname">${e(name)}</span></button>`).join('')}</div>`;
      } else if (k === 'artist') {
        body = `<div class="dshm-rptk-name">${e(card.answer)}</div>` + say(fmt(t('rptArtistPlays'), { n: statInt(card.plays), p: card.pct })) + (guess ? `<p class="dshm-rptk-verdict rpt-guess-line">${e(t(guess === 'right' ? 'rptGuessRight' : 'rptGuessWrong'))}</p>` : '');
        strip = [[statInt(meta.artists), t('statArtists')], [statInt(meta.songs), t('statSongs')]];
      } else if (k === 'song') {
        const a = card.byPlays, b = card.byTime;
        const it = (s, val) => (s ? `<div class="dshm-rptk-entry"><div class="dshm-rptk-title">${e(quoted(s.title))}</div><div class="dshm-rptk-artist">${e(s.artist)}</div><div class="dshm-rptk-fig">${e(val)}</div></div>` : '');
        if (card.same || !a || !b) body = it(a, fmt(t('rptSongTimes'), { n: statInt(a && a.plays) })) + say(t('rptSongSame'));
        else body = it(a, fmt(t('rptSongTimes'), { n: statInt(a.plays) })) + '<div class="dshm-rptk-gap"></div>' + it(b, fmt(t('rptSongMins'), { m: statInt(Math.round((b.seconds || 0) / 60)) })) + say(t('rptSongHook'));
      } else if (k === 'rhythm') {
        /* 7×24 热力格：有播放的格子用强调色、透明度按次数；峰值小时在句子和读数条里 */
        const grid = card.grid || [], max = Math.max(1, ...grid.flat()), days = [...String(t('rptWeekdays') || '一二三四五六日')].slice(0, 7);
        body = `<div class="dshm-rptk-grid">${days.map((d, r) => `<b>${e(d)}</b>` + Array.from({ length: 24 }, (_, c) => { const v = (grid[r] || [])[c] || 0; return `<i${v ? ` class="on" style="opacity:${(0.2 + (0.8 * v) / max).toFixed(2)}"` : ''}></i>`; }).join('')).join('')}</div><div class="dshm-rptk-ticks"><span></span>${ticks}</div>`
          + say(fmt(t('rptRhythmHook'), { h: card.peakHour })) + (card.night ? say(fmt(t('rptRhythmNight'), { n: statInt(card.night) }), 'dshm-rptk-sub') : '');
        strip = [[pad2(card.peakHour) + ':00', t('rptPeakLabel')], [statInt(card.total), t('statPlays')]];
      } else if (k === 'dayslice') {
        const arr = card.byHour || [], max = Math.max(1, ...arr), peak = arr.indexOf(max);
        body = `<div class="dshm-rptk-bars">${arr.map((v, i) => `<i${i === peak ? ' class="on"' : ''} style="height:${v ? Math.max(1, Math.round((v / max) * 100)) : 0}%"></i>`).join('')}</div><div class="dshm-rptk-bticks">${ticks}</div>`
          + say(fmt(t('rptSliceHook'), { d: mdOf(card.date, t), n: statInt(card.plays) }));
        strip = [[statInt(card.activeDays), t('rptActiveLabel')]];
      } else if (k === 'craziest') {
        body = `<div class="dshm-rptk-date">${e(mdOf(card.date, t))}</div>` + big(card.plays, { size: 72, unit: t('playsUnit') }) + say(t('rptCraziestHook'), 'dshm-rptk-sub');
        strip = [[statInt(meta.activeDays), t('rptActiveLabel')]];
      } else if (k === 'reach') {
        const pct = card.pct == null ? 0 : card.pct, dec = pct % 1 ? 1 : 0;
        body = big(pct, { size: 220, suffix: '%', dec, anim: card.pct != null }) + `<div class="dshm-rptk-bar"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>` + say(fmt(t('rptReachHook'), { total: statInt(card.total), played: statInt(card.played) })) + (card.online ? say(fmt(t('rptReachOnline'), { n: statInt(card.online) }), 'dshm-rptk-sub') : '');
      } else if (k === 'streak') {
        body = big(card.longest, { unit: t('statDayUnit') }) + say(t('rptStreakHook')) + say(fmt(t('rptStreakSub'), { active: statInt(card.activeDays), days: meta.days }), 'dshm-rptk-sub')
          + (card.opener ? say(fmt(t('rptOpener'), { n: card.opener.days, title: card.opener.title }), 'dshm-rptk-sub dshm-rptk-accent') : '');
        strip = [[statInt(meta.activeDays), t('rptActiveLabel')]];
      } else if (k === 'sign') {
        /* 全书唯一的衬线字 + 线框印章（跟强调色）；印章压在字的右下角，像画上的落款 */
        body = `<div class="dshm-rptk-glyph"><span class="dshm-rptk-signchar rpt-sign-char">${e(card.char)}</span><span class="dshm-rptk-seal rpt-sign-seal">${e(card.char)}</span></div><div class="dshm-rptk-signname rpt-sign-name">${e((card.near ? t('rptSignNear') + ' ' : '') + rptSignName(card.key, t))}</div>`
          + (card.modifiers && card.modifiers.length ? `<p class="dshm-rptk-sub rpt-sign-mod">${e(fmt(t('rptSignMod'), { mods: card.modifiers.map((m) => rptSignName(m.key, t)).join(t('rptSignJoin')) }))}</p>` : '');
      } else if (k === 'playlist') {
        const items = card.items || [];
        body = `<div class="dshm-rptk-rows">${items.slice(0, 9).map((it, i) => `<div class="dshm-rptk-row"><span class="dshm-rptk-n">${pad2(i + 1)}</span><div><div class="dshm-rptk-rowtitle">${e(it.title)}</div><div class="dshm-rptk-rowsub">${e(it.artist)}</div></div></div>`).join('')}</div>`
          + (items.length > 9 ? say(fmt(t('rptMore'), { n: items.length - 9 }), 'dshm-rptk-sub') : '') + say(fmt(t(week ? 'rptPlaylistHookWeek' : 'rptPlaylistHook'), { n: items.length }), 'dshm-rptk-sub');
      } else if (k === 'memories') {
        const items = card.items || [];
        const lead = covers && covers[0];
        const rest = (covers || []).slice(1, 4).map((x) => `<img src="${x}" alt=""/>`).join('');
        body = `<div class="dshm-rptk-memglow"></div>`
          + (lead
            ? `<div class="dshm-rptk-memhero"><img class="dshm-rptk-memlead" src="${lead}" alt=""/><div class="dshm-rptk-memside">${rest ? `<div class="dshm-rptk-memthumbs">${rest}</div>` : ''}${card.dateText ? `<div class="dshm-rptk-time">${e(card.dateText)}</div>` : ''}<div class="dshm-rptk-title">${e(card.label || t('memTitle'))}</div></div></div>`
            : ((card.dateText ? `<div class="dshm-rptk-time">${e(card.dateText)}</div>` : '') + `<div class="dshm-rptk-title">${e(card.label || t('memTitle'))}</div>`))
          + say(fmt(t('memCardSub'), { plays: statInt(card.plays || 0), songs: statInt(card.songs || items.length) }), 'dshm-rptk-sub')
          + `<div class="dshm-rptk-rows" style="margin-top:20px">${items.slice(0, 3).map((it, i) => `<div class="dshm-rptk-row"><span class="dshm-rptk-n">${pad2(i + 1)}</span><div><div class="dshm-rptk-rowtitle">${e(it.title || t('untitled'))}</div><div class="dshm-rptk-rowsub">${e((it.artist || t('unknownArtist')) + (it.plays > 1 ? ' × ' + it.plays : ''))}</div></div></div>`).join('')}</div>`;
      } else if (k === 'amber') {
        const u = covers && covers[0];
        const when = [card.dateText, card.timeLabel, card.weatherLabel].filter(Boolean).join(' · ');
        body = (when ? `<div class="dshm-rptk-time">${e(when)}</div>` : '')
          + `<p class="dshm-rptk-amber-quote">“${e(card.lyric || card.title || '')}”</p>`
          + (card.trans ? `<p class="dshm-rptk-amber-trans">${e(card.trans)}</p>` : '')
          + (card.note ? `<p class="dshm-rptk-amber-note">${e(card.note)}</p>` : '')
          + `<div class="dshm-rptk-amber-meta">${u ? `<img src="${u}" alt=""/>` : ''}<div><div class="dshm-rptk-rowtitle">${e(quoted(card.title || ''))}</div><div class="dshm-rptk-rowsub">${e(card.artist || '')}${card.album ? ' · ' + e(card.album) : ''}</div></div></div>`;
      } else if (k === 'mixtape') {
        const items = card.items || [];
        const mini = (covers || []).slice(0, 4).map((x) => `<img src="${x}" alt=""/>`).join('');
        body = (mini ? `<div class="dshm-rptk-mini">${mini}</div>` : '')
          + `<div class="dshm-rptk-title">${e(card.title || '')}</div>`
          + (card.desc ? say(card.desc, 'dshm-rptk-sub') : '')
          + `<div class="dshm-rptk-rows" style="margin-top:24px">${items.slice(0, 8).map((it, i) => `<div class="dshm-rptk-row"><span class="dshm-rptk-n">${pad2(i + 1)}</span><div><div class="dshm-rptk-rowtitle">${e(it.title || '')}</div><div class="dshm-rptk-rowsub">${e(it.artist || '')}</div></div></div>`).join('')}</div>`
          + (items.length > 8 ? say(fmt(t('rptMore'), { n: items.length - 8 }), 'dshm-rptk-sub') : '');
        if (card.durationLabel) strip = [[fmt(t('mixtapeTrackCount'), { n: items.length }), 'SIDE A'], [card.durationLabel, t('rptDaysLabel')]];
      }
      const brand = `<div class="dshm-rptk-brand${k === 'cover' && cls === '' ? ' dshm-rptk-brandimg' : ''}"><span>${e(t('rptFooter'))}</span><span>${e(t('rptBrand'))}</span></div>`;
      const headL = skin === 'terminal' ? '$ dsh-music ' + kind + (year ? ' ' + year : '') : (k === 'memories' ? t('memTitle') : k === 'amber' ? t('amberTitle') : k === 'mixtape' ? 'MIXTAPE' : t(week ? 'rptTitleWeek' : 'rptTitle'));
      const headR = (k === 'memories' || k === 'amber') ? (card.dateText || year) : k === 'mixtape' ? (card.durationLabel || year) : (week ? mdOf(meta.from, t) : year);
      const page = `<div xmlns="http://www.w3.org/1999/xhtml" class="dshm-rptk dshm-rptk-k-${k}${cls}${rCls}${skin === 'terminal' ? ' dshm-rptk-term' : skin === 'spring' ? ' dshm-rptk-spring' : ''}" style="${vars}"><style>${RPT_CSS}</style>`
        + (head ? `<div class="dshm-rptk-head"><span>${e(headL)}</span><span>${e(headR)}</span></div>` : '')
        + (k === 'cover' ? body : `<div class="dshm-rptk-body">${body}</div>`)
        + (strip ? `<div class="dshm-rptk-strip">${strip.map(([v, l]) => `<div><b>${e(v)}</b><span>${e(l)}</span></div>`).join('')}</div>` : '')
        + (foot ? `<p class="dshm-rptk-foot">${e(reportFootnote(card, t, meta))}</p>` : '') + brand + '</div>';
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim.w}" height="${dim.h}" viewBox="0 0 ${dim.w} ${dim.h}"><foreignObject width="${dim.w}" height="${dim.h}">${page}</foreignObject></svg>`;
    }

    /* 导出：同一个 SVG 字符串画到 canvas（2x）出 PNG——预览 = 导出。剪贴板走 ClipboardItem；Safari 要求 clipboard.write 在手势里同步发起，
     * 所以把 Blob 的 promise 直接塞进去。没有 ClipboardItem / clipboard → 退回下载并提示。只在浏览器里跑。 */
    const svgToPngBlob = (svg, scale = 2) => new Promise((resolve, reject) => {
      if (typeof document === 'undefined' || typeof Image === 'undefined') { reject(new Error('no DOM')); return; }
      const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
      const w = m ? Number(m[1]) : RPT_W, h = m ? Number(m[2]) : RPT_H;
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = w * scale; canvas.height = h * scale;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png');
        } catch (err) { reject(err); }
      };
      img.onerror = () => reject(new Error('SVG decode'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    const downloadBlob = (blob, name) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    const copySvg = async (svg) => {
      if (typeof ClipboardItem === 'undefined' || typeof navigator === 'undefined' || !navigator.clipboard || !navigator.clipboard.write) {
        throw Object.assign(new Error('no ClipboardItem'), { fallback: true });
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': svgToPngBlob(svg) })]);
    };
    const exportName = (meta, idx, kind, ratio = '4:5') => {
      const tag = meta.date || meta.year || '';
      const num = idx != null ? '-' + pad2(idx + 1) : '';
      const r = ratio && ratio !== '4:5' ? '-' + ratio.replace(':', 'x') : '';
      return 'dsh-music-' + kind + (tag ? '-' + tag : '') + num + r + '.png';
    };
    async function runCardExport({ html, name, copy, t, say }) {
      try {
        if (copy) await copySvg(html); else downloadBlob(await svgToPngBlob(html), name);
        say(t(copy ? 'rptCopied' : 'rptSaved'));
      } catch (err) {
        if (copy && err && err.fallback) {
          try { downloadBlob(await svgToPngBlob(html), name); say(t('rptCopyFail')); return; } catch (err2) { err = err2; }
        }
        say(fmt(t('rptExportFail'), { msg: (err && err.message) || String(err) }), true);
      }
    }
    function CardPreviewModal({ t, title, card, meta = {}, kind = 'memories', coverUrls = [], coverAccent, extraActions = null, onClose }) {
      const [skin, setSkin] = useState('almanac');
      const [ratio, setRatio] = useState('4:5');
      const [notice, setNotice] = useState('');
      const [covers, setCovers] = useState([]);
      const closeRef = useRef(null);
      const onCloseRef = useRef(onClose);
      onCloseRef.current = onClose;
      const firstUrl = coverUrls && coverUrls[0] ? imgUrl(coverUrls[0]) : null;
      const accent = coverAccent ? useCoverAccent(coverAccent, firstUrl) : null;
      useEffect(() => { if (closeRef.current && typeof closeRef.current.focus === 'function') closeRef.current.focus(); }, []);
      useEffect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
        const onKey = (e) => { if (e && e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, []);
      useEffect(() => {
        let alive = true;
        if (coverUrls && coverUrls.length) Promise.all(coverUrls.slice(0, 4).map((u) => coverDataUrl(imgUrl(u)).catch(() => null))).then((res) => { if (alive) setCovers(res.filter(Boolean)); });
        return () => { alive = false; };
      }, [coverUrls.join('|')]);
      useEffect(() => { if (typeof notice !== 'string' || !notice) return undefined; const id = setTimeout(() => setNotice(''), 2600); return () => clearTimeout(id); }, [notice]);
      const html = cardHtml(card, { skin, ratio, t, meta, kind, accent, covers });
      const say = (msg, alert) => setNotice(alert ? { text: msg, alert: true } : msg);
      const note = typeof notice === 'string' ? (notice ? { text: notice } : null) : notice;
      const name = exportName(meta, null, kind, ratio);
      return h('div', { className: 'dshm-modal-mask', role: 'presentation', onClick: (e) => { if (e.target === e.currentTarget) onClose(); } },
        h('div', { className: 'dshm-modal dshm-mem-card-modal', role: 'dialog', 'aria-modal': true, 'aria-label': title },
          h('div', { className: 'dshm-lyricsfix-head' },
            h('h3', { className: 'dshm-modal-title' }, title),
            h(IconButton, { ref: closeRef, label: t('closeBtn'), onClick: onClose }, h(IconClose, { size: 16 }))),
          h('div', { className: 'dshm-mem-ctl' },
            h('div', { className: 'dshm-mem-ctl-group', role: 'group', 'aria-label': t('rptRatio') },
              Object.keys(RPT_RATIOS).map((r) => h('button', {
                key: r, type: 'button', className: cx('dshm-chipbtn', 'dshm-mem-ratio-' + r.replace(':', 'x'), ratio === r && 'dshm-chipbtn-on'),
                'aria-pressed': ratio === r, onClick: () => setRatio(r),
              }, r))),
            h('div', { className: 'dshm-mem-ctl-group', role: 'group', 'aria-label': t('rptSkin') },
              ['almanac', 'terminal', 'spring'].map((s) => h('button', {
                key: s, type: 'button', className: cx('dshm-chipbtn', 'dshm-mem-skin-' + s, skin === s && 'dshm-chipbtn-on'),
                'aria-pressed': skin === s, onClick: () => setSkin(s),
              }, t(s === 'almanac' ? 'rptSkinAlmanac' : s === 'terminal' ? 'rptSkinTerminal' : 'rptSkinSpring'))))),
          h('div', { className: 'dshm-mem-stage' },
            h('div', { className: 'dshm-rpt-card', 'data-ratio': ratio, role: 'img', 'aria-label': title, dangerouslySetInnerHTML: { __html: html } })),
          note ? h('div', { className: 'dshm-rpt-notice', role: note.alert ? 'alert' : 'status' }, note.text) : null,
          h('div', { className: 'dshm-modal-actions' },
            extraActions ? (typeof extraActions === 'function' ? extraActions(say) : extraActions) : null,
            h('button', { type: 'button', className: 'dshm-wbtn dshm-mem-copy', onClick: () => runCardExport({ html, name, copy: true, t, say }) }, h(IconCopy, { size: 14 }), ' ', t('rptCopy')),
            h('button', { type: 'button', className: 'dshm-wbtn dshm-wbtn-primary dshm-mem-export', onClick: () => runCardExport({ html, name, copy: false, t, say }) }, h(IconDownload, { size: 14 }), ' ', t('rptExportPng')))));
    }

    function AmberSaveDialog({ t, track, lyric, trans, timeSec, weather, amber, coverAccent, onClose, onSaved }) {
      const [note, setNote] = useState('');
      const [busy, setBusy] = useState(false);
      const [savedItem, setSavedItem] = useState(null);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e && e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      if (savedItem) {
        const dStr = new Date(savedItem.createdAt || Date.now()).toISOString().slice(0, 10);
        return h(CardPreviewModal, {
          t, title: t('amberTitle'), kind: 'amber', coverAccent,
          coverUrls: savedItem.coverUrl ? [savedItem.coverUrl] : [],
          meta: { year: dStr.slice(0, 4), date: dStr },
          card: {
            kind: 'amber', title: savedItem.title, artist: savedItem.artist, album: savedItem.album,
            lyric: savedItem.lyric, trans: savedItem.trans, note: savedItem.note,
            dateText: dayLabel(savedItem.createdAt || Date.now(), t),
            timeLabel: savedItem.timeSec != null ? fmt(t('amberPlaysAt'), { time: formatTime(savedItem.timeSec) }) : '',
            weatherLabel: savedItem.weather && savedItem.weather.label ? savedItem.weather.label : '',
          },
          onClose,
        });
      }
      const save = async () => {
        if (busy || !amber) return;
        setBusy(true); setErr('');
        try {
          const item = await amber.add({
            trackId: track && track.id ? track.id : null,
            title: (track && track.title) || t('untitled'),
            artist: (track && track.artist) || t('unknownArtist'),
            album: (track && track.album) || '',
            coverUrl: (track && track.coverUrl) || null,
            lyric: lyric || ((track && track.title) || ''),
            trans: trans || '',
            timeSec: Number.isFinite(timeSec) ? timeSec : null,
            weather: weather && weather.scene ? { scene: weather.scene, phase: weather.phase || null, label: weather.scene } : null,
            note: note.trim(),
            source: 'panel',
          });
          setSavedItem(item);
          if (onSaved) onSaved(item);
        } catch (e) {
          setErr((e && e.message) || String(e));
        } finally {
          setBusy(false);
        }
      };
      return h('div', { className: 'dshm-modal-mask', role: 'presentation', onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); } },
        h('div', { className: 'dshm-modal dshm-amber-modal', role: 'dialog', 'aria-modal': true, 'aria-label': t('amberSaveTitle') },
          h('div', { className: 'dshm-lyricsfix-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconAmber, { size: 15 }), ' ', t('amberSaveTitle')),
            h(IconButton, { label: t('closeBtn'), disabled: busy, onClick: onClose }, h(IconClose, { size: 16 }))),
          h('div', { className: 'dshm-amber-preview' },
            h('p', { className: 'dshm-amber-quote' }, '“', lyric || ((track && track.title) || t('untitled')), '”'),
            trans ? h('p', { className: 'dshm-amber-trans' }, trans) : null,
            h('div', { className: 'dshm-amber-by' }, (track && track.title) || '', ' — ', (track && track.artist) || '')),
          h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-amber-note' }, t('amberNoteLabel')),
          h('input', {
            id: 'dshm-amber-note', ref: inputRef, className: 'dshm-lyricsfix-input', value: note,
            maxLength: 300, placeholder: t('amberNotePh'), disabled: busy,
            onChange: (e) => setNote(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } },
          }),
          err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null,
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', disabled: busy, onClick: onClose }, t('cancelBtn')),
            h('button', { type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy, onClick: save },
              h(IconAmber, { size: 14 }), ' ', busy ? t('amberSaving') : t('amberSaveBtn')))));
    }
    /* 封面：取图 → 缩到 720px 内 → data URL 内联进书页（SVG 当图片用时不引外部图；导出同一串）。拿不到就返回 null，封面退成平装 */
    const coverDataUrl = async (url) => {
      const blob = await (await fetch(url)).blob();
      const src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('read')); r.readAsDataURL(blob); });
      if (typeof document === 'undefined' || typeof Image === 'undefined') return src;
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('decode')); im.src = src; });
      const s = Math.min(1, 720 / Math.max(img.width || 720, img.height || 720));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.width || 720) * s)); c.height = Math.max(1, Math.round((img.height || 720) * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82);
    };

    /* 入口正门：历史页顶上一行「册子」，常驻；年末年初临时入口缩减为顶部历史 tab 旁的「年终总结」按钮（12 月 1 日 – 次年 1 月 5 日，1 月 6 日起自动收起）。
     * 没拆过带一个小圆点。「拆没拆」记在 dsh-music.prefs.report.openedYear（不新增存储键）。 */
    const rptYear = () => new Date().getFullYear();
    const rptOpened = (year) => { try { return (readPrefs().report || {}).openedYear === year; } catch { return false; } };
    const rptInSeason = (now = new Date()) => { const m = now.getMonth(); return m === 11 || (m === 0 && now.getDate() <= 5); };
    function ReportEntry({ t, year, fresh, covers, sub, onOpen, className }) {
      const cells = [0, 1, 2, 3].map((i) => (covers && covers[i] && covers[i].coverUrl) || null);
      return h('button', { type: 'button', className: cx('dshm-rpt-entry', className), onClick: onOpen, title: t('rptOpenTitle'), 'data-dshm-fresh': fresh ? 'true' : undefined },
        cells.some(Boolean)
          ? h('span', { className: 'dshm-rpt-entry-covers', 'aria-hidden': true }, cells.map((u, i) => h('i', { key: i, style: u ? { backgroundImage: 'url("' + imgUrl(u) + '")' } : undefined })))
          : h('span', { className: 'dshm-rpt-entry-spine', 'aria-hidden': true }, String(year).slice(2)),
        h('span', { className: 'dshm-rpt-entry-text' },
          h('span', { className: 'dshm-rpt-entry-title' }, fresh ? h('i', { className: 'dshm-rpt-entry-dot', 'aria-hidden': true }) : null, fmt(t('rptEntryTitle'), { year })),
          h('span', { className: 'dshm-rpt-entry-sub' }, sub)),
        h('span', { className: 'dshm-rpt-entry-cta' }, t(fresh ? 'rptShelfOpen' : 'rptShelfOpenDone'), h(IconChevronRight, { size: 13 })));
    }

    /* 翻页 / 皮肤 / ⋯ 菜单 / 拆封 / 加载态 / 低数据态。←/→ 翻页由这里的 window 监听管（面板的全局快捷键在报告视图里让路）；Esc 回退走全局那条（菜单开着时先关菜单）。
     * useState 的顺序别动：smoke 的 test hook 按初值 + 顺序认（页码 = 第一个 0、皮肤 = 'almanac'、猜 = 唯一的 null、歌单 = 第一个 false）。 */
    function ReportView({ t, history, useHistory, goBack, kind, playlists, openView, coverAccent }) {
      const r = (useHistory && useHistory((st) => st.report)) || { status: 'idle', data: null, error: null };
      const range = kind === 'week' ? '7d' : 'ytd';
      const [page, setPage] = useState(0);
      const [skin, setSkin] = useState('almanac');
      const [ratio, setRatio] = useState('4:5');
      const [notice, setNotice] = useState(''); /* 一句话结果：字符串 = 状态（2.6s 自己走）；{ text, alert } = 失败（留到下一次操作） */
      const [guess, setGuess] = useState(null); /* 先猜后揭：年鉴的年度歌手卡点了候选才揭晓（本周回声不猜） */
      const [pl, setPl] = useState(false); /* 歌单卡：false 没生成 | 'busy' | { id } 已生成 */
      const [menuOpen, setMenuOpen] = useState(false);
      const [sealed, setSealed] = useState(() => kind === 'year' && !rptOpened(rptYear())); /* 上新：今年的年鉴没拆过 → 印章盖着封面，点了才拆 */
      const [unsealing, setUnsealing] = useState(0);
      const [dir, setDir] = useState(0); /* 翻页方向：1 从右推入、-1 从左推入 */
      const [covers, setCovers] = useState([]); /* 封面的 data URL（取不到就空） */
      const cardRef = useRef(null);
      const menuRef = useRef(null);
      const drag = useRef(null);
      const wheelAt = useRef(0);
      useEffect(() => { history.loadReport({ range, kind }); }, [range, kind]);
      const data = r.data && !r.data.thin ? r.data : null;
      const total = data ? data.cards.length : 0;
      const idx = Math.min(page, Math.max(0, total - 1));
      const last = idx >= total - 1;
      const card = data ? data.cards[idx] : null;
      const coverCard = data ? data.cards.find((c) => c.kind === 'cover') : null;
      const coverUrl = coverCard && coverCard.covers && coverCard.covers[0] ? imgUrl('/dsh-music/cover/' + coverCard.covers[0]) : null;
      const accentColor = coverAccent ? useCoverAccent(coverAccent, coverUrl) : null; /* 每人一套色：从第一张封面取（取过当场就有，没取过先空） */
      useEffect(() => {
        const list = (coverCard && coverCard.covers) || [];
        let alive = true;
        if (list.length) Promise.all(list.map((id) => coverDataUrl(imgUrl('/dsh-music/cover/' + id)).catch(() => null))).then((urls) => { if (alive) setCovers(urls.filter(Boolean)); });
        return () => { alive = false; };
      }, [coverCard]);
      const guessing = !!card && card.kind === 'artist' && kind === 'year' && !guess;
      const html = card ? cardHtml(card, { skin, ratio, t, meta: data.meta, kind, guess: guess ? (guess.pick === card.answer ? 'right' : 'wrong') : null, asking: guessing, accent: accentColor, covers }) : '';
      const next = () => { setDir(1); setPage((p) => Math.min(Math.max(0, total - 1), p + 1)); };
      const prev = () => { setDir(-1); setPage((p) => Math.max(0, p - 1)); };
      const jump = (i) => { setDir(i >= idx ? 1 : -1); setPage(i); };
      const say = (msg, alert) => setNotice(alert ? { text: msg, alert: true } : msg);
      useEffect(() => { if (typeof notice !== 'string' || !notice) return undefined; const id = setTimeout(() => setNotice(''), 2600); return () => clearTimeout(id); }, [notice]);
      /* 数字滚动：书页里带 data-rpt-count 的那个数从 0 滚到目标（900ms ease-out，只改 textContent）；reduced-motion 下不动（模板里已是终值） */
      useEffect(() => {
        const root = cardRef.current;
        if (!root || reducedMotion() || typeof requestAnimationFrame !== 'function' || typeof performance === 'undefined') return undefined;
        const nodes = [...root.querySelectorAll('[data-rpt-count]')];
        if (!nodes.length) return undefined;
        const t0 = performance.now(), dur = 900;
        let raf = 0;
        const paint = (now) => {
          const k = Math.min(1, (now - t0) / dur), e = 1 - (1 - k) ** 3;
          for (const n of nodes) n.textContent = rptNum(Number(n.getAttribute('data-rpt-count')) * e, Number(n.getAttribute('data-rpt-dec')) || 0) + (n.getAttribute('data-rpt-suffix') || '');
          if (k < 1) raf = requestAnimationFrame(paint);
        };
        paint(t0);
        return () => cancelAnimationFrame(raf);
      }, [html]);
      /* ⋯ 菜单：点外面 / Esc 关闭（Esc 在捕获阶段截住，不让全局那条把报告也关了） */
      useEffect(() => {
        if (!menuOpen || typeof document === 'undefined' || !document.addEventListener) return undefined;
        const onDoc = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuOpen(false); } };
        document.addEventListener('pointerdown', onDoc, true);
        document.addEventListener('keydown', onKey, true);
        return () => { document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true); };
      }, [menuOpen]);
      /* 拖拽翻页：按住拖动，卡片跟手偏转；松手超过 60px 翻页、否则弹回 */
      const onPointerDown = (e) => { if (sealed || guessing || !total || e.button !== 0) return; drag.current = { x: e.clientX, dx: 0 }; };
      const onPointerMove = (e) => { const d = drag.current; if (!d) return; d.dx = e.clientX - d.x; if (cardRef.current) cardRef.current.style.transform = 'translateX(' + Math.round(d.dx * 0.35) + 'px) rotate(' + (d.dx / 90).toFixed(2) + 'deg)'; };
      const onPointerUp = () => { const d = drag.current; drag.current = null; if (!d) return; if (cardRef.current) cardRef.current.style.transform = ''; if (d.dx > 60) prev(); else if (d.dx < -60) next(); };
      /* 拆封：印章弹走、纸清晰（reduced-motion 下直接拿掉），同时记下「今年拆过了」 */
      const unseal = () => {
        if (!sealed || unsealing) return;
        setUnsealing(1);
        try { writePrefs({ report: { ...(readPrefs().report || {}), openedAt: Date.now(), openedYear: data ? data.meta.year : rptYear() } }); } catch { /* 偏好写不进去不影响看 */ }
        if (reducedMotion()) { setSealed(false); setUnsealing(0); return; }
        setTimeout(() => { setSealed(false); setUnsealing(0); }, 520);
      };
      /* 舞台上的点击：拆封前 = 拆；猜的那页 = 点候选（data-pick 委托）；其余 = 下一张 */
      const onStageClick = (e) => {
        if (sealed) { unseal(); return; }
        const pick = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-pick]') : null;
        if (pick) { setGuess({ pick: pick.getAttribute('data-pick') }); return; }
        if (guessing || !total) return;
        if (last) { jump(0); return; } /* 末页点卡片 = 回到封面（歌单卡右侧那格给了「生成歌单」） */
        next();
      };
      const onWheel = (e) => {
        if (sealed || guessing || !total || Math.abs(e.deltaY) < 12) return;
        const now = Date.now();
        if (now - wheelAt.current < 450) return;
        wheelAt.current = now;
        if (e.deltaY > 0) next(); else prev();
      };
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onKey = (e) => {
          const el = e.target && e.target.tagName;
          if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el) || (sealed && e.key !== 'Escape')) return;
          if (e.key === ' ' && el === 'BUTTON') return; /* 键上的空格是点击 */
          if (guessing && /^[1-4]$/.test(e.key) && card && (card.candidates || [])[+e.key - 1]) { e.preventDefault(); setGuess({ pick: card.candidates[+e.key - 1] }); return; } /* 猜：数字键选候选 */
          if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { if (guessing) return; e.preventDefault(); next(); }
          else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { if (guessing) return; e.preventDefault(); prev(); }
          else if (e.key === 'Home') { if (guessing) return; e.preventDefault(); jump(0); }
          else if (e.key === 'End') { if (guessing) return; e.preventDefault(); jump(Math.max(0, total - 1)); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [total, sealed, guessing, card]);
      /* 生成年度 / 本周歌单：主机侧封卷（source: story + frozen），同一份报告重复点找回已有的；失败在页眉说一句 */
      const makePlaylist = async () => {
        if (!card || !playlists) return;
        setPl('busy');
        try {
          const p = await playlists.createStory({
            title: fmt(t(kind === 'week' ? 'rptPlTitleWeek' : 'rptPlTitle'), { year: data.meta.year, date: data.meta.from }),
            desc: fmt(t('rptPlDesc'), { year: data.meta.year, n: card.items.length }),
            items: card.items, source: 'story', frozen: true, params: { report: kind, key: String(kind === 'week' ? data.meta.from : data.meta.year) },
          });
          setPl({ id: p.id });
        } catch (err) { setPl(false); say(fmt(t('rptPlFail'), { msg: (err && err.message) || String(err) }), true); }
      };
      /* 分享文案：预填一句 + 话题标签（年度字 + 小时数），只写字符串到剪贴板——分享是用户自己的动作，插件不代发 */
      const shareText = () => {
        const hours = data && data.cards.find((c) => c.kind === 'hours');
        const sign = data && data.cards.find((c) => c.kind === 'sign');
        if (!hours || !sign) return;
        const text = fmt(t('rptShareText'), { year: data.meta.year, h: statInt(hours.hours), char: sign.char });
        const write = typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard'));
        write.then(() => say(t('rptShared')), (err) => say(fmt(t('rptExportFail'), { msg: (err && err.message) || String(err) }), true));
      };
      /* 导出当前这页：copy = 写剪贴板（不支持就退回下载）；否则下载 PNG。结果 / 失败原因在页眉说一句 */
      const exportCard = (copy) => (card ? runCardExport({ html, name: exportName(data.meta, idx, kind, ratio), copy, t, say }) : Promise.resolve());
      const note = typeof notice === 'string' ? { text: notice } : (notice || null);
      const hasSign = !!data && data.cards.some((c) => c.kind === 'sign');
      /* 顶部：关闭 / 刊名 / 一句话结果 / ⋯（存 PNG · 复制图片 · 分享文案 · 皮肤） */
      const bar = h('div', { className: 'dshm-rpt-top' },
        h(IconButton, { label: t('rptClose'), onClick: goBack }, h(IconClose, { size: 16 })),
        h('span', { className: 'dshm-rpt-title' }, kind === 'week' ? t('rptTitleWeek') : t('rptTitle') + (data && data.meta.year ? ' ' + data.meta.year : '')),
        note ? h('span', { className: 'dshm-rpt-notice', role: note.alert ? 'alert' : 'status' }, note.text) : null,
        h('span', { className: 'dshm-rpt-spacer' }),
        h('div', { className: 'dshm-rpt-more', ref: menuRef },
          h(IconButton, { label: t('rptMenu'), 'aria-haspopup': 'menu', 'aria-expanded': menuOpen, active: menuOpen, onClick: () => setMenuOpen((v) => !v) }, h(IconMore, { size: 16 })),
          h('div', { className: 'dshm-rpt-menu', role: 'menu', 'aria-label': t('rptMenu'), hidden: !menuOpen },
            h('button', { type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-rpt-export', disabled: !card || guessing || sealed, onClick: () => { setMenuOpen(false); exportCard(false); } }, h(IconDownload, { size: 14 }), h('span', null, t('rptExportPng'))),
            h('button', { type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-rpt-copy', disabled: !card || guessing || sealed, onClick: () => { setMenuOpen(false); exportCard(true); } }, h(IconCopy, { size: 14 }), h('span', null, t('rptCopy'))),
            hasSign ? h('button', { type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-rpt-share', onClick: () => { setMenuOpen(false); shareText(); } }, h(IconLink, { size: 14 }), h('span', null, t('rptShare'))) : null,
            h('div', { className: 'dshm-rpt-menu-cap' }, t('rptSkin')),
            ['almanac', 'terminal', 'spring'].map((s) => h('button', {
              key: s, type: 'button', role: 'menuitem', className: cx('dshm-mini-menuitem', 'dshm-rpt-skin-' + s, skin === s && 'dshm-mini-menuitem-on'), 'aria-pressed': skin === s,
              onClick: () => { setMenuOpen(false); setSkin(s); },
            }, h(IconCheck, { size: 14, className: 'dshm-rpt-check' }), h('span', null, t(s === 'almanac' ? 'rptSkinAlmanac' : s === 'terminal' ? 'rptSkinTerminal' : 'rptSkinSpring')))),
            h('div', { className: 'dshm-rpt-menu-cap' }, t('rptRatio')),
            Object.keys(RPT_RATIOS).map((rt) => h('button', {
              key: rt, type: 'button', role: 'menuitem', className: cx('dshm-mini-menuitem', 'dshm-rpt-ratio-' + rt.replace(':', 'x'), ratio === rt && 'dshm-mini-menuitem-on'), 'aria-pressed': ratio === rt,
              onClick: () => { setMenuOpen(false); setRatio(rt); },
            }, h(IconCheck, { size: 14, className: 'dshm-rpt-check' }), h('span', null, t(RPT_RATIOS[rt].label)))))));
      /* 底部：‹ 进度条（每张一段，点了直达） › + 右侧那颗：歌单卡 = 生成 / 去看歌单，其余 = 下一张（末张变「回到封面」）；拆封中全部让位 */
      const nav = total ? h('div', { className: 'dshm-rpt-nav' },
        h(IconButton, { label: t('rptPrev'), disabled: idx === 0 || sealed, onClick: prev }, h(IconChevronLeft, { size: 15 })),
        h('div', { className: 'dshm-rpt-track', role: 'tablist', 'aria-label': fmt(t('rptPage'), { i: idx + 1, n: total }) }, data.cards.map((c, i) => h('button', {
          key: i, type: 'button', role: 'tab', 'aria-selected': i === idx, 'aria-label': fmt(t('rptPage'), { i: i + 1, n: total }),
          className: cx('dshm-rpt-seg', i === idx && 'dshm-rpt-seg-on'), style: i === idx && accentColor ? { background: accentColor } : undefined,
          disabled: sealed, onClick: () => jump(i),
        }))),
        h(IconButton, { label: t('rptNext'), disabled: last || sealed, onClick: next }, h(IconChevronRight, { size: 15 })),
        card.kind === 'playlist' && playlists
          ? (pl && pl.id
            ? h('button', { type: 'button', className: 'dshm-rpt-next dshm-rpt-pl-open', onClick: () => openView('library', { libTabWish: 'playlists', playlistOpenId: pl.id }) }, t('rptPlOpen'), h(IconChevronRight, { size: 14 }))
            : h('button', { type: 'button', className: 'dshm-rpt-next dshm-rpt-pl-make', disabled: pl === 'busy', onClick: makePlaylist }, h(IconPlus, { size: 14 }), t(kind === 'week' ? 'rptPlMakeWeek' : 'rptPlMake')))
          : h('button', { type: 'button', className: 'dshm-rpt-next dshm-rpt-primary', disabled: sealed, onClick: last ? () => jump(0) : next }, last ? t('rptBackToCover') : t('rptNext'), h(IconChevronRight, { size: 14 }))) : null;
      let body;
      if (r.status === 'error') {
        body = h(EmptyState, { icon: h(IconAlert, { size: 30 }), tone: 'error', title: t('rptError'), body: r.error || '' },
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => history.loadReport({ range, kind }) }, t('rptRetry')));
      } else if (!r.data) {
        body = h('div', { className: 'dshm-rpt-loading' }, t('rptLoading'));
      } else if (!data) {
        body = h(EmptyState, { icon: h(PluginLogo, { size: 44, alt: '' }), title: t('rptThinTitle'), body: r.data.meta.plays ? fmt(t('rptThinBody'), { since: r.data.meta.since, n: r.data.meta.plays }) : t('rptThinEmpty') });
      } else {
        body = h('div', {
          className: cx('dshm-rpt-stage', sealed && 'dshm-rpt-sealed', unsealing && 'dshm-rpt-unsealing', dir > 0 && 'dshm-rpt-from-r', dir < 0 && 'dshm-rpt-from-l', guessing && 'dshm-rpt-ask'),
          onClick: onStageClick, onWheel, onPointerDown, onPointerMove, onPointerUp,
        },
          /* key 跟页码 / 皮肤 / 猜没猜走：换页时重挂，进场动效从头播。猜的那页里有按钮，不能整个当图片 */
          h('div', {
            key: idx + ':' + skin + ':' + (guess ? 1 : 0), ref: cardRef, className: 'dshm-rpt-card', 'data-ratio': ratio, role: guessing ? undefined : 'img',
            'aria-label': guessing ? undefined : reportFootnote(card, t, data.meta), dangerouslySetInnerHTML: { __html: html },
          }),
          sealed ? h('button', { type: 'button', className: 'dshm-rpt-seal', 'aria-label': t('rptSealedHint'), onClick: (e) => { e.stopPropagation(); unseal(); } },
            h('span', { className: 'dshm-rpt-seal-stamp', style: accentColor ? { background: accentColor } : undefined, 'aria-hidden': true }, '耳'),
            h('span', { className: 'dshm-rpt-seal-hint' }, t('rptSealedHint'))) : null);
      }
      return h('div', { className: 'dshm-rpt', 'data-dshm-view': 'report' }, bar, body, nav);
    }

    /* v0.9.0 声音琥珀架：展示用户封存的歌词书签卡，点卡片可导图，点删除可移除 */
    function AmberShelf({ t, amber, useAmber, tracks, player, coverAccent, onNotice }) {
      const snap = useAmber ? useAmber((st) => st) : { status: 'idle', items: [] };
      const [preview, setPreview] = useState(null);
      const [askConfirm, confirmDialog] = useConfirm(t);
      const items = Array.isArray(snap.items) ? snap.items : [];
      useEffect(() => { if (amber && snap.status === 'idle') amber.load(); }, [amber, snap.status]);
      if (!amber || !items.length) return null;
      const playAmber = (it) => {
        const tr = it.trackId ? tracks.find((x) => x.id === it.trackId) : tracks.find((x) => normalizeZh(x.title) === normalizeZh(it.title) && normalizeZh(x.artist) === normalizeZh(it.artist));
        if (!tr) { if (onNotice) onNotice(t('topUnplayable')); return; }
        player.playTracks([tr], 0);
      };
      const del = async (e, it) => {
        e.stopPropagation();
        const ok = await askConfirm({ title: t('amberDelete'), body: fmt(t('amberDeleteConfirm'), { title: it.title || '' }), confirmLabel: t('deleteTrack'), danger: true });
        if (ok) amber.remove(it.id).catch(() => {});
      };
      const dStr = preview ? new Date(preview.createdAt || Date.now()).toISOString().slice(0, 10) : '';
      return h('section', { className: 'dshm-amber-shelf', 'aria-label': t('amberTitle') },
        h('div', { className: 'dshm-mem-head' }, h(IconAmber, { size: 13 }), h('span', { className: 'dshm-mem-title' }, t('amberTitle')), h('span', { className: 'dshm-count' }, String(items.length))),
        h('div', { className: 'dshm-amber-grid', role: 'list' },
          items.slice(0, 12).map((it) => h('div', {
            key: it.id, className: 'dshm-amber-card', role: 'listitem',
            onClick: () => setPreview(it),
          },
            h('div', { className: 'dshm-amber-card-top' },
              h('span', { className: 'dshm-amber-card-date' }, dayLabel(it.createdAt || Date.now(), t)),
              h(IconButton, { label: t('amberDelete'), onClick: (e) => del(e, it) }, h(IconClose, { size: 12 }))),
            h('p', { className: 'dshm-amber-card-quote' }, '“', it.lyric || it.title, '”'),
            it.note ? h('p', { className: 'dshm-amber-card-note dshm-ellipsis' }, it.note) : null,
            h('div', { className: 'dshm-amber-card-foot' },
              h(Thumb, { src: it.coverUrl, size: 24 }),
              h('span', { className: 'dshm-ellipsis' }, (it.title || '') + (it.artist ? ' · ' + it.artist : '')),
              h(IconButton, { label: t('playTrack'), onClick: (e) => { e.stopPropagation(); playAmber(it); } }, h(IconPlay, { size: 12 })))))),
        preview ? portalToBody(h(CardPreviewModal, {
          t, title: t('amberTitle'), kind: 'amber', coverAccent,
          coverUrls: preview.coverUrl ? [preview.coverUrl] : [],
          meta: { year: dStr.slice(0, 4), date: dStr },
          card: {
            kind: 'amber', title: preview.title, artist: preview.artist, album: preview.album,
            lyric: preview.lyric, trans: preview.trans, note: preview.note,
            dateText: dayLabel(preview.createdAt || Date.now(), t),
            timeLabel: preview.timeSec != null ? fmt(t('amberPlaysAt'), { time: formatTime(preview.timeSec) }) : '',
            weatherLabel: preview.weather && preview.weather.label ? preview.weather.label : '',
          },
          onClose: () => setPreview(null),
        })) : null,
        confirmDialog);
    }

    function HistoryView({ t, history, player, openArtistPage, artistImages, likes, amber, useAmber, useHistory, useLibrary, useArtistImages, useLikes, usePlayer, warm, useWarm, openView, coverAccent }) {
      const s = useHistory((st) => st);
      const [notice, setNotice] = useState('');
      const [listMode, setListMode] = useListMode();
      const playing = usePlayer ? usePlayer((st) => !!st.playing) : false;
      const currentId = usePlayer ? usePlayer((st) => (st.track && st.track.id) || null) : null;
      const tracks = useLibrary ? useLibrary((st) => st.tracks) : [];
      /* 收听统计图表：统计区只有图表这一种形态，时间范围记在偏好里（默认近 30 天） */
      const [statRange, setStatRange] = useState(readStatRange);
      const [memJumpGroup, setMemJumpGroup] = useState(null);
      const chart = s.chart || { status: 'idle', range: null, data: null, error: null, loading: false };
      const chooseRange = (next) => { writePrefs({ statRange: next }); setStatRange(readStatRange()); };
      /* 进页即拉取；驻留期间 15s 低频轮询兜底（本机播放事件另由 report→refreshSoon 即时推送，
       * 轮询只为覆盖其它窗口写入的事件；载荷不变时 store 不通知，无重渲染开销）。 */
      useEffect(() => {
        history.load(50);
        const timer = setInterval(() => history.load(50), 15000);
        return () => clearInterval(timer);
      }, []);
      /* 把当前范围告诉历史服务（之后每次 load() 顺带刷新图表）；离开历史页就不再取 */
      useEffect(() => {
        history.useChart(statRange);
        return () => history.useChart(null);
      }, [statRange]);
      const coverOf = (ev) => {
        const tr = ev.trackId && tracks.find((x) => x.id === ev.trackId);
        /* 在线曲不在曲库：用它落库的封面快照兜底 */
        return tr && tr.coverUrl ? tr.coverUrl : ((ev && ev.coverUrl) || null);
      };
      let list;
      const events = s.events || [];
      if (s.status === 'loading' && events.length === 0) {
        list = h(React.Fragment, null,
          h('div', { className: 'dshm-lyrics-hint' }, t('historyLoading')),
          h(SkeletonRows, { t }));
      } else if (s.status === 'error' && events.length === 0) {
        list = h(EmptyState, {
          icon: h(IconAlert, { size: 30 }), tone: 'error',
          title: t('historyError'), body: s.error || '',
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => history.load(50) }, t('lyricsRetry')));
      } else if (events.length === 0) {
        list = h(EmptyState, { icon: h(PluginLogo, { size: 44, alt: '' }), title: t('historyEmpty') });
      } else {
        /* 历史时间线：时间线用「开始出声」的时刻分日 / 排序 / 显示。新记录带 startedAt；
         * 旧记录没这个字段就按「上报时刻 − 已听时长」回推，和主机同一口径。 */
        const playAt = (ev) => {
          if (Number.isFinite(ev && ev.startedAt)) return ev.startedAt;
          const ts = (ev && ev.timestamp) || Date.now();
          const dur = Number(ev && ev.durationSeconds) || 0;
          const c = Number.isFinite(ev && ev.completion) ? ev.completion : 0;
          return dur > 0 && c > 0 ? ts - Math.round(dur * c * 1000) : ts;
        };
        const clockOf = (ts) => {
          const d = new Date(ts);
          return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        };
        const groups = [];
        let last = null;
        for (const ev of events) {
          const k = dayKeyOf(playAt(ev));
          if (k !== last) { groups.push({ key: k, items: [] }); last = k; }
          groups[groups.length - 1].items.push(ev);
        }
        const trackById = (ev) => (ev && ev.trackId ? tracks.find((x) => x.id === ev.trackId) : null);
        const queue = [];
        for (const ev of events) {
          const tr = trackById(ev);
          if (tr && !queue.some((x) => x.id === tr.id)) queue.push(tr);
        }
        const playHistory = (ev) => {
          const tr = trackById(ev);
          if (!tr) return;
          const idx = queue.findIndex((x) => x.id === tr.id);
          player.playTracks(queue, idx >= 0 ? idx : 0);
        };
        /* 三十八期：历史页的形态键放在列表头右侧（与曲库同一枚 ListModeToggle）；封面墙形态按天分成几面墙（SongTile，统一操作条） */
        const modeKey = h(ListModeToggle, { t, listMode, onToggle: setListMode });
        const groupHead = (g) => h('div', { className: 'dshm-hgroup-label' },
          dayLabel(playAt(g.items[0]), t),
          h('span', { className: 'dshm-count' }, g.items.length + ' ' + t('playsUnit')));
        const dedupe = (items) => {
          const seen = new Set(); const out = [];
          for (const ev of items) { const tr = trackById(ev); if (!tr || seen.has(tr.id)) continue; seen.add(tr.id); out.push(tr); }
          return out;
        };
        if (listMode === 'wall') {
          list = h('div', { className: 'dshm-hlist' },
            h('div', { className: 'dshm-queue-head' },
              h('span', { className: 'dshm-queue-title' }, t('historyTitle')),
              h('span', { className: 'dshm-count' }, s.total + ' ' + t('playsUnit')),
              h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-col-play',
                disabled: queue.length === 0,
                title: t('playList'), 'aria-label': t('playList'),
                onClick: () => player.playTracks(queue, 0),
              }, h(IconPlay, { size: 13 })),
              h('span', { className: 'dshm-head-spacer' }),
              modeKey),
            notice ? h('div', { className: 'dshm-mode-hint', role: 'status' }, notice) : null,
            groups.map((g) => h('section', { className: 'dshm-hgroup', key: g.key },
              groupHead(g),
              h(SongWall, { className: 'dshm-wall-compact', items: dedupe(g.items), isCurrent: (tr) => currentId === tr.id, playing, t, likes, useLikes,
                onPlay: (tr) => { const idx = queue.findIndex((x) => x.id === tr.id); player.playTracks(queue, idx >= 0 ? idx : 0); }, onToggle: player.toggle,
                onOpenArtist: openArtistPage, onQueue: (tr, where) => (where === 'end' ? player.queueEnd(tr) : player.playNext(tr)) }))));
        } else {
        list = h('div', { className: 'dshm-hlist' },
          h('div', { className: 'dshm-queue-head' },
            h('span', { className: 'dshm-queue-title' }, t('historyTitle')),
            h('span', { className: 'dshm-count' }, s.total + ' ' + t('playsUnit')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-col-play',
              disabled: queue.length === 0,
              title: t('playList'), 'aria-label': t('playList'),
              onClick: () => player.playTracks(queue, 0),
            }, h(IconPlay, { size: 13 })),
            h('span', { className: 'dshm-head-spacer' }),
            modeKey),
          groups.map((g) => h('section', { className: 'dshm-hgroup', key: g.key },
            h('div', { className: 'dshm-hgroup-label' },
              dayLabel(playAt(g.items[0]), t),
              h('span', { className: 'dshm-count' }, g.items.length + ' ' + t('playsUnit'))),
            /* 历史时间线：当日/每日播放记录 = 时间线。每条 = 开始时刻（等宽数字，放左边栏）+ 轴上的节点
             * + 一首歌。节点颜色沿用完成度三档（听完/听到一半/前段就切）；行仍是原来的行，鼠标、键盘、
             * 点歌、歌手入口都不变。时间线只是视觉重排，不合并、不去重——同一首播几次就画几个节点。 */
            h('ol', { className: 'dshm-tl' },
              g.items.map((ev, i) => {
                const pct = Math.round((ev.completion || 0) * 100);
                const tone = pct >= 80 ? 'good' : pct >= 40 ? 'mid' : 'low';
                const tr = trackById(ev);
                const at = playAt(ev);
                const dur = Number(ev.durationSeconds) || Number(tr && tr.duration) || 0;
                return h('li', {
                  className: cx('dshm-hrow', 'dshm-tl-row', tr && 'dshm-hrow-click'), key: i,
                  onClick: tr ? () => playHistory(ev) : undefined,
                },
                  h('time', { className: 'dshm-tl-time', dateTime: new Date(at).toISOString(), title: new Date(at).toLocaleString() }, clockOf(at)),
                  h('span', { className: 'dshm-tl-node dshm-tl-node-' + tone, 'aria-hidden': true }),
                  tr
                    ? h('button', {
                      type: 'button', className: 'dshm-hrow-play',
                      'aria-label': t('playTrack') + ': ' + (ev.title || t('untitled')),
                      title: t('playTrack'),
                      onClick: (e) => { e.stopPropagation(); playHistory(ev); },
                    }, h(Thumb, { src: coverOf(ev), size: 40 }))
                    : h(Thumb, { src: coverOf(ev), size: 40 }),
                  h('div', { className: 'dshm-row-info' },
                    h('div', { className: 'dshm-row-title dshm-ellipsis' }, ev.title || ev.trackId || ''),
                    ev.artist
                      ? h('button', {
                          type: 'button', className: 'dshm-row-sub dshm-ellipsis dshm-row-sub-btn',
                          title: t('artistOpen'), onClick: (e) => { e.stopPropagation(); openArtistPage(ev.artist); },
                        },
                          h(ArtistAvatar, { name: ev.artist, size: 16, service: artistImages, useArtistImages }),
                          h('span', { className: 'dshm-ellipsis' }, ev.artist))
                      : h('div', { className: 'dshm-row-sub dshm-ellipsis' }, '')),
                  h('div', { className: 'dshm-hrow-meta' },
                    /* 三十二期：完成度是固定四格（跳过 / 进度条 / 百分比 / 时长）。
                     * 历史时间线：开始时刻移到左边时间线上了，右边这格改放曲长（formatTime），信息不重复。 */
                    h('span', { className: 'dshm-hskip' + (ev.skipped ? '' : ' dshm-hskip-off'), 'aria-hidden': ev.skipped ? undefined : true }, t('historySkipped')),
                    h('span', { className: 'dshm-hbar dshm-hbar-' + tone, title: t('historyComplete') + ' ' + pct + '%', role: 'img', 'aria-label': t('historyComplete') + ' ' + pct + '%' },
                      h('div', { style: { width: pct + '%' } })),
                    h('span', { className: 'dshm-hbadge dshm-hbadge-' + tone }, pct < 80 ? pct + '%' : ''),
                    h('span', { className: 'dshm-htime' }, dur > 0 ? formatTime(dur) : '')));
              })))));
        }
      }

      const memGroups = (s.memories && Array.isArray(s.memories.groups)) ? s.memories.groups : [];
      const barTitles = (chart && chart.data && Array.isArray(chart.data.titles)) ? chart.data.titles : [];
      const memJumpData = buildMemoryCardData(t, memJumpGroup, tracks);
      return h('div', { className: 'dshm-history-page' },
        notice ? h('div', { className: 'dshm-mode-hint', role: 'status', style: { margin: '6px 8px 0' } }, notice) : null,
        /* 耳朵年鉴正门：历史页顶上一行「册子」，常驻（首页那本只在年末年初上架；唱片主题页脚不再放文字链） */
        openView ? h(ReportEntry, { t, year: rptYear(), fresh: !rptOpened(rptYear()), sub: t('rptEntrySubHist'), className: 'dshm-rpt-entry-hist', onOpen: () => openView('report', { reportKind: 'year' }) }) : null,
        h(StatToolbar, { t, range: statRange, onRange: chooseRange, titles: barTitles, onMemories: memGroups.length ? () => setMemJumpGroup(memGroups[0]) : null, onWeek: openView && new Date().getDay() === 1 ? () => openView('report', { reportKind: 'week' }) : null }),
        h(StatsCharts, { t, chart, tracks, player, openArtistPage, artistImages, useArtistImages, onNotice: setNotice, onRetry: () => history.useChart(statRange) }),
        h(MemoriesBlock, { t, memories: s.memories, tracks, player, onNotice: setNotice, coverAccent }),
        amber ? h(AmberShelf, { t, amber, useAmber, tracks, player, coverAccent, onNotice: setNotice }) : null,
        memJumpData ? portalToBody(h(CardPreviewModal, { t, title: t('memCardTitle'), card: memJumpData.card, meta: memJumpData.meta, kind: 'memories', coverUrls: memJumpData.covers, coverAccent, onClose: () => setMemJumpGroup(null) })) : null,
        list);
    }

    /* ================================================================
     * 11b. Lyrics panel (S2): synced LRC highlight + auto-scroll
     * ================================================================ */
    function lyricsSourceLabel(source, t) {
      if (source === 'embedded') return t('lyricsSourceEmbedded');
      if (source === 'lrclib') return t('lyricsSourceLrclib');
      if (source === 'sidecar') return t('lyricsSourceSidecar');
      if (source === 'netease') return t('lyricsSourceNetease');
      if (source === 'qq') return t('lyricsSourceQq');
      if (source === 'amll') return t('lyricsSourceAmll');
      if (source === 'web') return t('lyricsSourceWeb');
      if (source === 'manual') return t('lyricsSourceManual');
      return source || '';
    }

    /* ================================================================
     * 11b-1. 逐字高亮（§3.15）：句子带词级时间（words: [{ t, d, text }]，来自 AMLL 那一路）时，当前句按词从左往右亮。
     * ================================================================ */
    /* 一个词唱了几成。纯规则单独拿出来，测试好钉。d = 0 表示这个词没有时长——到了时刻就整词亮。 */
    function wordFill(word, pos) {
      if (!word || !(pos >= word.t)) return 0;
      return word.d > 0 ? Math.min(1, (pos - word.t) / word.d) : 1;
    }
    /* 播放位置约 250ms 才更新一次，逐字填充要比这细：两次更新之间按墙钟外推，60ms 一步。
     * 只有「播放中 + 当前句带词级时间」才起定时器（need），其余时候不占资源。 */
    const FINE_CLOCK_MS = 60;
    function useFinePosition(position, playing, need) {
      const now = Date.now();
      const anchor = useRef(null);
      const prev = anchor.current;
      if (!prev || prev.position !== position || prev.playing !== playing) anchor.current = { position, playing, at: now };
      const [, setTick] = useState(0);
      useEffect(() => {
        if (!playing || !need) return undefined;
        const timer = setInterval(() => setTick((n) => (n + 1) % 1e9), FINE_CLOCK_MS);
        return () => clearInterval(timer);
      }, [playing, need]);
      const base = anchor.current;
      return playing ? base.position + (now - base.at) / 1000 : base.position;
    }
    /* 一个词 = 底字（还没唱到的颜色）+ 盖在上面的一份同文字的「已唱」层，用 clip-path 按进度从左往右露出来。
     * 不用 background-clip:text 做渐变：系统开了「强制高对比度」时那种做法会让整句消失。
     * 盖层对读屏隐藏（文字只读一份）、不可选中（复制歌词不会出现两遍）。词前面的空格放在外面，高亮只盖得住字。 */
    function LyricWords({ words, pos }) {
      return h(React.Fragment, null, words.flatMap((word) => {
        const lead = /^\s+/.exec(word.text || '');
        const text = lead ? word.text.slice(lead[0].length) : (word.text || '');
        const fill = wordFill(word, pos);
        const el = h('span', { className: 'dshm-word' }, text,
          fill > 0 ? h('span', {
            className: 'dshm-word-fill', 'aria-hidden': true,
            style: fill >= 1 ? undefined : { clipPath: `inset(0 ${Math.round((1 - fill) * 1000) / 10}% 0 0)` },
          }, text) : null);
        return lead ? [lead[0], el] : [el];
      }));
    }

    /* ================================================================
     * 11b-2. 歌词修正弹窗（0.8.23）：选原因 → 换一版 / 贴一版 / 标纯音乐 / 恢复自动匹配 / 只反馈。
     * 原因和说明跟着任何一个动作一起留档（feedback.jsonl，只在本机）。
     * ================================================================ */
    const LYRICS_FIX_REASONS = ['Wrong', 'Timing', 'Text', 'Missing', 'Instrumental', 'Translation', 'Other'];

    function LyricsFixDialog({ t, track, lyrics, current, onClose }) {
      const trackId = track.id;
      const [reason, setReason] = useState(null);
      const [note, setNote] = useState('');
      const [text, setText] = useState('');
      const [cands, setCands] = useState({ status: 'loading', list: [], meta: null });
      const [busy, setBusy] = useState(null);
      const [error, setError] = useState(null);
      const closeRef = useRef(null);
      const onCloseRef = useRef(onClose);
      onCloseRef.current = onClose;

      useEffect(() => {
        let alive = true;
        setCands({ status: 'loading', list: [], meta: null });
        lyrics.candidates(trackId, track).then(
          (c) => { if (alive) setCands({ status: 'ready', list: (c && c.list) || [], meta: c }); },
          (err) => { if (alive) setCands({ status: 'error', list: [], error: (err && err.message) || String(err) }); },
        );
        return () => { alive = false; };
      }, [trackId]);

      /* 焦点只落一次；键盘监听不跟着每次重渲染重建（歌词面板随播放进度频繁重渲染，onClose 每次都是新函数） */
      useEffect(() => {
        if (closeRef.current && closeRef.current.focus) closeRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [trackId]);

      const feedback = { reason, note: note.trim() || undefined };
      const canSend = !!(feedback.reason || feedback.note);
      const isInstrumental = !!(current && (current.instrumental || current.source === 'instrumental'));

      async function run(kind, body, after) {
        setBusy(kind);
        setError(null);
        try {
          const data = await lyrics.fix(trackId, kind, body, track);
          if (data && data.error) throw new Error(data.message || data.error);
          if (after) after(data); else onClose();
        } catch (err) {
          setError((err && err.message) || String(err));
        } finally {
          setBusy(null);
        }
      }

      const list = cands.list || [];
      let listBody;
      if (cands.status === 'loading') listBody = h('div', { className: 'dshm-lyricsfix-empty' }, t('lyricsFixCandidatesLoading'));
      else if (cands.status === 'error') listBody = h('div', { className: 'dshm-lyricsfix-empty dshm-errorline', role: 'alert' }, t('lyricsFixCandidatesError') + '：' + cands.error);
      else if (!list.length) listBody = h('div', { className: 'dshm-lyricsfix-empty' }, t('lyricsFixCandidatesEmpty'));
      else listBody = h('div', { className: 'dshm-picker-list dshm-lyricsfix-cands', role: 'list', 'aria-label': t('lyricsFixCandidates') },
        list.map((c, i) => h('button', {
          key: c.key || i,
          type: 'button',
          role: 'listitem',
          className: cx('dshm-pick', c.current && 'dshm-pick-on'),
          'aria-current': c.current ? 'true' : undefined,
          disabled: !!busy || !!c.current,
          title: c.current ? t('lyricsFixCurrent') : t('lyricsFixUseHint'),
          onClick: () => run('pick', { candidate: { source: c.source, id: c.id, title: c.title, artists: c.artists, duration: c.duration }, ...feedback }),
        },
          h('div', { className: 'dshm-pick-main' },
            h('span', { className: 'dshm-pick-title' }, c.title || ''),
            h('span', { className: 'dshm-pick-artist' }, (c.artists || []).join(' / ') || t('unknownArtist'))),
          h('div', { className: 'dshm-pick-meta' }, [
            h('span', { key: 's' }, lyricsSourceLabel(c.source, t)),
            Number.isFinite(c.duration) ? h('span', { key: 'd' }, formatTime(Math.round(c.duration))) : null,
            c.current ? h('span', { key: 'c', className: 'dshm-lyricsfix-cur' }, t('lyricsFixCurrent')) : null,
            c.artistMatch ? h('span', { key: 'a', className: 'dshm-lyricsfix-ok' }, t('lyricsFixArtistMatch')) : null,
            c.synced ? h('span', { key: 't' }, t('lyricsFixSynced')) : null,
            c.weak ? h('span', { key: 'w', className: 'dshm-pick-flag' }, t('lyricsFixWeak')) : null,
            c.scriptMiss ? h('span', { key: 'x', className: 'dshm-pick-flag' }, t('lyricsFixScriptMiss')) : null,
          ].filter(Boolean)))));

      const pasteReady = !!text.trim();
      return h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget) onClose(); },
      }, h('div', { className: 'dshm-modal dshm-lyricsfix', role: 'dialog', 'aria-modal': true, 'aria-label': t('lyricsFixTitle') },
        h('div', { className: 'dshm-lyricsfix-head' },
          h('h3', { className: 'dshm-modal-title' }, t('lyricsFixTitle')),
          h(IconButton, { ref: closeRef, label: t('lyricsFixClose'), onClick: onClose, disabled: !!busy }, h(IconClose, { size: 16 }))),
        h('p', { className: 'dshm-modal-body' }, t('lyricsFixSub')),
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixReason')),
        h('div', { className: 'dshm-lyricsfix-reasons', role: 'group', 'aria-label': t('lyricsFixReason') },
          LYRICS_FIX_REASONS.map((r) => h('button', {
            key: r, type: 'button', className: cx('dshm-chipbtn', reason === r && 'dshm-chipbtn-on'),
            'aria-pressed': reason === r, disabled: !!busy,
            onClick: () => setReason(reason === r ? null : r),
          }, t('lyricsFixReason' + r)))),
        h('input', {
          className: 'dshm-lyricsfix-input', type: 'text', value: note, maxLength: 200, disabled: !!busy,
          placeholder: t('lyricsFixNotePlaceholder'), 'aria-label': t('lyricsFixNote'),
          onChange: (e) => setNote(e.target.value),
        }),
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixCandidates')),
        listBody,
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixPasting')),
        h('div', { className: 'dshm-lyricsfix-paste' },
          h('textarea', {
            className: 'dshm-textarea', value: text, rows: 3, spellCheck: false, disabled: !!busy,
            placeholder: t('lyricsFixPastePlaceholder'), 'aria-label': t('lyricsFixPasting'),
            onChange: (e) => setText(e.target.value),
          }),
          h('button', {
            type: 'button', className: cx('dshm-wbtn', pasteReady && 'dshm-wbtn-primary'),
            disabled: !!busy || !pasteReady, onClick: () => run('edit', { text, ...feedback }),
          }, busy === 'edit' ? t('lyricsFixBusy') : t('lyricsFixSave'))),
        error ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), error) : null,
        h('div', { className: 'dshm-modal-actions dshm-lyricsfix-actions' },
          current && current.picked
            ? h('button', { type: 'button', className: 'dshm-wbtn', disabled: !!busy, onClick: () => run('reset', feedback) }, busy === 'reset' ? t('lyricsFixBusy') : t('lyricsFixReset'))
            : null,
          !isInstrumental
            ? h('button', { type: 'button', className: 'dshm-wbtn', disabled: !!busy, onClick: () => run('edit', { instrumental: true, ...feedback }) }, t('lyricsFixInstrumental'))
            : null,
          h('button', {
            type: 'button', className: cx('dshm-wbtn', canSend && 'dshm-wbtn-primary'),
            disabled: !!busy || !canSend, title: canSend ? undefined : t('lyricsFixSendHint'),
            onClick: () => run('feedback', feedback),
          }, busy === 'feedback' ? t('lyricsFixBusy') : t('lyricsFixSend')))));
    }

    function LyricsPanel({ t, lyrics, player, amber, weatherNow, coverAccent, useLyrics, usePlayer }) {
      const track = usePlayer((s) => s.track);
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const playing = usePlayer((s) => s.playing);
      const trackId = track ? track.id : null;
      const snap = useLyrics((s) => (s.trackId === trackId ? s : null));
      const [lyricOffset, setLyricOffset] = useLyricOffset(trackId);
      const [showTrans, setShowTrans] = useLyricTrans();
      const [fixOpen, setFixOpen] = useState(false);
      const [amberOpen, setAmberOpen] = useState(false);
      useEffect(() => { setFixOpen(false); setAmberOpen(false); }, [trackId]);

      useEffect(() => { if (trackId) lyrics.load(trackId, { track }); }, [trackId]);

      const scrollRef = useRef(null);
      const activeRef = useRef(null);
      /* 用户刚点了某一句：短暂忽略自动滚动，免得歌词框在 seek 后「抢」回位置 */
      const seekHoldRef = useRef(0);
      const lines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      const effPos = position - lyricOffset;
      let activeIdx = -1;
      if (lines && lines.length) {
        for (let i = 0; i < lines.length; i++) {
          const tm = lines[i].time;
          if (tm == null) continue;
          if (effPos + 0.2 >= tm) activeIdx = i;
          else break;
        }
      }
      useEffect(() => {
        if (Date.now() < seekHoldRef.current) return;
        const el = activeRef.current, box = scrollRef.current;
        if (el && box) {
          box.scrollTo({
            top: el.offsetTop - box.clientHeight * 0.42 + el.clientHeight / 2,
            behavior: 'smooth',
          });
        }
      }, [activeIdx]);

      /* §3.15：当前句带词级时间才需要细时钟（位置更新之间的外推） */
      const activeWords = lines && activeIdx >= 0 ? lines[activeIdx].words : null;
      const fine = useFinePosition(position, playing, Array.isArray(activeWords) && activeWords.length > 0);
      const effFine = fine - lyricOffset;

      if (!track || !snap) return null;

      /* 点击任意一句 → 跳到那句的时间（含本曲偏移）。这是所有歌词界面的第一直觉。 */
      const playerApi = player || (usePlayer && usePlayer.getSnapshot ? usePlayer.getSnapshot() : null);
      function seekTo(line) {
        if (line.time == null || !playerApi || typeof playerApi.seek !== 'function') return;
        seekHoldRef.current = Date.now() + 900;
        playerApi.seek(Math.max(0, line.time + lyricOffset));
      }

      const hasTrans = !!(lines && lines.length && ((snap.data && snap.data.hasTrans) || lines.some((l) => l && l.trans)));
      let body;
      if (snap.status === 'loading') {
        body = h('div', { className: 'dshm-lyrics-hint' }, t('lyricsLoading'));
      } else if (snap.status === 'error') {
        body = h(React.Fragment, null,
          h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('lyricsError') + '：' + snap.error),
          h('button', { type: 'button', className: 'dshm-chipbtn', style: { alignSelf: 'flex-start', margin: '6px 10px 0' }, onClick: () => lyrics.load(trackId, { force: true }) }, t('lyricsRetry')));
      } else if (!snap.data || snap.data.source === 'none' || snap.data.source === 'instrumental' || snap.data.instrumental) {
        const instrumental = !!(snap.data && (snap.data.instrumental || snap.data.source === 'instrumental'));
        body = h(React.Fragment, null,
          h('div', { className: 'dshm-lyrics-empty' },
            h('div', { className: 'dshm-lyrics-hint' }, instrumental ? t('lyricsInstrumental') : (snap.data && snap.data.message) || t('lyricsNotFound')),
            instrumental ? null : h('div', { className: 'dshm-lyrics-hint' }, t('lyricsNotFoundBody')),
            h('div', { className: 'dshm-lyricsfix-row' },
              instrumental ? null : h('button', {
                type: 'button', className: 'dshm-chipbtn',
                onClick: () => lyrics.load(trackId, { force: true }),
              }, t('lyricsSearchAgain')),
              /* 没词可以贴一版；标成了纯音乐也可以说「不是」 */
              h('button', {
                type: 'button', className: 'dshm-chipbtn', onClick: () => setFixOpen(true),
              }, instrumental ? t('lyricsFixNotInstrumental') : t('lyricsFixManualEntry')))));
      } else if (lines && lines.length) {
        body = h('div', { className: 'dshm-lyrics-scroll', ref: scrollRef, role: 'list' },
          lines.map((line, i) => h('button', {
            key: i,
            type: 'button',
            ref: i === activeIdx ? activeRef : null,
            role: 'listitem',
            className: cx('dshm-lyric-line',
              i === activeIdx && 'dshm-lyric-line-active',
              i < activeIdx && 'dshm-lyric-line-past'),
            'data-dshm-dist': activeIdx >= 0 ? String(Math.min(4, Math.abs(i - activeIdx))) : undefined,
            'aria-current': i === activeIdx ? 'true' : undefined,
            disabled: line.time == null,
            onClick: () => seekTo(line),
          },
            i === activeIdx && Array.isArray(line.words) && line.words.length
              ? h(LyricWords, { words: line.words, pos: effFine })
              : (line.text || '♪'),
            showTrans && line.trans ? h('span', { className: 'dshm-lyric-trans' }, line.trans) : null)));
      } else if (snap.data && snap.data.plain) {
        body = h('div', { className: 'dshm-plain-lyrics' }, snap.data.plain);
      } else {
        body = h('div', { className: 'dshm-lyrics-hint' }, t('lyricsNone'));
      }

      const synced = !!(lines && lines.length && snap.status !== 'loading');
      const hasLyrics = !!(snap.data && snap.data.source && snap.data.source !== 'none' && snap.data.source !== 'instrumental' && !snap.data.instrumental);
      const picked = !!(snap.data && snap.data.picked);
      const openFix = () => setFixOpen(true);
      const sourceLabel = hasLyrics ? lyricsSourceLabel(snap.data.source, t) : '';
      const offText = lyricOffset === 0 ? '0s' : (lyricOffset > 0 ? '+' : '−') + Math.abs(lyricOffset).toFixed(1) + 's';
      return h('section', { className: 'dshm-lyrics', 'aria-label': t('lyricsTitle') },
        /* 头部一行：来源 → 「歌词不对？」→ 偏移 / 双语译 → 已修正 / 撤销 → （右）点击跳转提示（紧凑抬头：不重复标题，入口是透明小字按钮） */
        h('div', { className: 'dshm-lyrics-head dshm-lyrics-head-bare' },
          hasLyrics
            ? h('span', { className: 'dshm-source-chip', title: t('lyricsSource') + ' · ' + sourceLabel }, sourceLabel)
            : null,
          hasLyrics && snap.status === 'ready'
            ? h('button', {
              type: 'button', className: 'dshm-lyricsfix-open', onClick: openFix,
              'aria-label': t('lyricsFixOpenAria'), title: t('lyricsFixOpen'),
            }, t('lyricsFixOpen'))
            : null,
          synced
            ? h('span', { className: 'dshm-lyr-offset', role: 'group', 'aria-label': fmt(t('lyricOffsetAria'), { offset: offText }), 'data-offset': String(lyricOffset) },
              h('button', {
                type: 'button', className: 'dshm-lyr-offbtn', disabled: lyricOffset <= -5,
                title: t('lyricOffsetEarly'), 'aria-label': t('lyricOffsetEarly'),
                onClick: () => setLyricOffset(lyricOffset - 0.2),
              }, '−'),
              h('button', {
                type: 'button', className: cx('dshm-lyr-offval', lyricOffset !== 0 && 'dshm-lyr-offval-on'), disabled: lyricOffset === 0,
                title: t('lyricOffsetReset'), 'aria-label': fmt(t('lyricOffsetAria'), { offset: offText }),
                onClick: () => setLyricOffset(0),
              }, offText),
              h('button', {
                type: 'button', className: 'dshm-lyr-offbtn', disabled: lyricOffset >= 5,
                title: t('lyricOffsetLate'), 'aria-label': t('lyricOffsetLate'),
                onClick: () => setLyricOffset(lyricOffset + 0.2),
              }, '+'))
            : null,
          hasTrans
            ? h('button', {
              type: 'button', className: cx('dshm-chipbtn', 'dshm-lyr-transbtn', showTrans && 'dshm-chipbtn-on'),
              'aria-pressed': showTrans,
              title: t(showTrans ? 'lyricTransHide' : 'lyricTransShow'),
              'aria-label': t(showTrans ? 'lyricTransHide' : 'lyricTransShow'),
              onClick: () => setShowTrans(!showTrans),
            }, t('lyricTransShort'))
            : null,
          picked ? h('span', { className: 'dshm-source-chip dshm-source-chip-picked', title: t('lyricsFixPickedHint') }, t('lyricsFixPicked')) : null,
          picked ? h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-lyricsfix-open', disabled: snap.status === 'loading',
            onClick: () => lyrics.fix(trackId, 'reset', {}, track).catch(() => {}),
          }, t('lyricsFixUndo')) : null,
          amber && hasLyrics ? h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-amber-trigger',
            title: t('amberSaveAria'), 'aria-label': t('amberSaveAria'),
            onClick: () => setAmberOpen(true),
          }, h(IconAmber, { size: 12 }), t('amberSave')) : null,
          synced ? h('span', { className: 'dshm-lyrics-hint' }, t('lyricsClickHint')) : null),
        body,
        fixOpen && track ? portalToBody(h(LyricsFixDialog, { t, track, lyrics, current: snap.data, onClose: () => setFixOpen(false) })) : null,
        amberOpen && track && amber ? portalToBody(h(AmberSaveDialog, {
          t, track, amber, coverAccent, weather: weatherNow, timeSec: position,
          lyric: (lines && activeIdx >= 0 && lines[activeIdx].text) || (lines && lines[0] && lines[0].text) || '',
          trans: (lines && activeIdx >= 0 && lines[activeIdx].trans) || '',
          onClose: () => setAmberOpen(false),
        })) : null);
    }

    /* ================================================================
     * 11c. Artist drawer (S2): intro / news / trivia / similar, cited
     * ================================================================ */
    function CiteMeta({ item, t }) {
      if (!item || (!item.source && !item.date && !item.url)) return null;
      return h('div', { className: 'dshm-acard-meta' },
        h('span', null, (item.source || t('citeSource')) + (item.date ? ' · ' + item.date : '')),
        item.url ? h('a', { href: item.url, target: '_blank', rel: 'noreferrer noopener' }, t('citeLink')) : null);
    }

