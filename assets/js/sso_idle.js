/**
 * SSO idle-session warning — shared across all client apps.
 *
 * Works with the Tier 2 SSO cookie structure:
 *   sso_token         (access,  ~15 min,  httponly)
 *   sso_refresh_token  (refresh, ~8 hours, httponly)
 *
 * Strategy: track idle time from last user interaction. When the user has been
 * idle for IDLE_THRESHOLD (default 12 min, i.e. 3 min before access token
 * expires), show a non-blocking overlay banner with a countdown and a
 * "Keep session" button. If not acknowledged, redirect to SSO login.
 *
 * The server-side poll (cek_token_sso every 60 s) remains the backstop —
 * this script just makes the experience graceful instead of a hard redirect.
 *
 * Per-app configuration is injected via a <script data-sso-idle-cfg> element
 * placed before this file in the HTML. Keys:
 *   cekUrl   : relative/absolute URL of the client's cek_token_sso endpoint
 *   keluarUrl: relative/absolute URL of the client's /keluar endpoint
 *   idleMin  : idle threshold in minutes (default 12)
 *   accessMin: access token lifetime in minutes (default 15)
 */
(function () {
    var cfg = {
        idleMin: 12,
        accessMin: 15,
        cekUrl: 'cek_token',
        keluarUrl: 'keluar'
    };
    var cfgEl = document.querySelector('script[data-sso-idle-cfg]');
    if (cfgEl) {
        try {
            var parsed = JSON.parse(cfgEl.textContent);
            Object.keys(parsed).forEach(function (k) {
                if (k in cfg) cfg[k] = parsed[k];
            });
        } catch (e) { /* use defaults */ }
    }

    var IDLE_MS = cfg.idleMin * 60 * 1000;
    var ACCESS_MS = cfg.accessMin * 60 * 1000;
    var POLL_INTERVAL = 60 * 1000;

    var URL_CEK = cfg.cekUrl;
    var URL_KELUAR = cfg.keluarUrl;
    
    var lastActivity = Date.now();
    var warnShown = false;
    var logoutPending = false;   // cegah doLogout() dipanggil 2x (countdown + poll)
    var alerted = false;         // cegah alert muncul 2x

    // ── activity tracking ────────────────────────────────────────────────
    // Hanya reset lastActivity. Jangan tutup dialog (hideWarn):
    // aktivitas normal (scroll / ketik / klik) tidak boleh menutup dialog
    // "Tetap Login" — bila ditutup, user kehilangan satu-satunya tombol
    // untuk membatalkan logout. Dialog hanya ditutup oleh:
    //   (a) user klik "Tetap Login" sendiri, atau
    //   (b) doLogout() menutupnya.
    ['mousedown', 'keydown', 'wheel', 'touchstart'].forEach(function (evt) {
        document.addEventListener(evt, function () {
            lastActivity = Date.now();
        }, true);
    });

    // ── overlay UI ──────────────────────────────────────────────────────
    // SweetAlert2 dipakai bila tersedia (global `Sweetalert2` dari UMD bundle
    // layout.php; fallback `Swal`). Jika tidak ada, fallback ke banner DOM.
    var idleSwalOpen = false;

    function showWarn(secondsLeft) {
        if (warnShown) return;
        warnShown = true;

        var sw = window.Sweetalert2 || window.Swal;
        if (sw) {
            idleSwalOpen = true;
            sw.fire({
                title: 'Sesi hampir berakhir',
                html: 'Sesi akan berakhir dalam <b><span id="sso-idle-sec">' + secondsLeft + '</span></b> detik karena tidak ada aktivitas.',
                icon: 'warning',
                confirmButtonText: 'Tetap Login',
                allowOutsideClick: false,
                allowEscapeKey: false,
                preConfirm: function () {
                    // "Tetap Login" diklik: reset idle + batalkan logout yang
                    // mungkin sudah ter-schedule. Dialog ditutup otomatis
                    // oleh SweetAlert2 setelah preConfirm return true.
                    lastActivity = Date.now();
                    cancelLogout();
                    return true;
                }
            }).then(function () {
                idleSwalOpen = false;
            });
            return;
        }

        var el = document.createElement('div');
        el.id = 'sso-idle-warn';
        el.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'right:0', 'z-index:99999',
            'background:#fff3cd', 'color:#856404', 'padding:10px 16px',
            'font-family:sans-serif', 'font-size:14px',
            'border-bottom:2px solid #ffc107',
            'display:flex', 'align-items:center', 'justify-content:space-between', 'gap:12px'
        ].join(';');

        var msg = document.createElement('span');
        msg.id = 'sso-idle-warn-msg';
        msg.textContent = 'Sesi akan berakhir dalam ' + secondsLeft + ' detik karena tidak ada aktivitas.';
        el.appendChild(msg);

        var btn = document.createElement('button');
        btn.textContent = 'Tetap Login';
        btn.style.cssText = [
            'background:#0d6efd', 'color:#fff', 'border:none', 'border-radius:4px',
            'padding:6px 18px', 'cursor:pointer', 'font-size:14px'
        ].join(';');
        btn.onclick = function () {
            lastActivity = Date.now();
            hideWarn();
        };
        el.appendChild(btn);

        document.body.appendChild(el);
    }

    function hideWarn() {
        warnShown = false;
        var el = document.getElementById('sso-idle-warn');
        if (el) el.remove();
        // Untuk path SweetAlert2, dialog ditutup secara otomatis oleh
        // SweetAlert2 (preConfirm return true → close). Di sini cukup
        // reset flag-nya; jangan panggil sw.close() (bisa bentrok).
        idleSwalOpen = false;
    }

    // ── countdown ticker (while warning is shown) ───────────────────────
    var countTimer = null;
    function startCountdown() {
        stopCountdown();
        var left = Math.max(0, Math.floor((ACCESS_MS - (Date.now() - lastActivity)) / 1000));
        var tick = function () {
            left--;
            var msg = document.getElementById('sso-idle-warn-msg');
            if (msg) msg.textContent = 'Sesi akan berakhir dalam ' + left + ' detik karena tidak ada aktivitas.';
            var secEl = document.getElementById('sso-idle-sec');
            if (secEl) secEl.textContent = left;
            if (left <= 0) {
                stopCountdown();
                doLogout();
                return;
            }
            countTimer = setTimeout(tick, 1000);
        };
        countTimer = setTimeout(tick, 1000);
    }
    function stopCountdown() {
        if (countTimer) { clearTimeout(countTimer); countTimer = null; }
    }

    // ── check if we should warn ─────────────────────────────────────────
    function checkIdle() {
        if (document.hidden) return;
        var idleMs = Date.now() - lastActivity;
        if (idleMs < IDLE_MS || warnShown) return;

        var secLeft = Math.max(0, Math.floor((ACCESS_MS - idleMs) / 1000));
        if (secLeft <= 0) {
            // Waktu sudah habis: langsung logout tanpa dialog countdown.
            doLogout();
            return;
        }

        showWarn(secLeft);
        startCountdown();
    }

    // ── server-side poll (Tier 2: handles refresh / revoke / block) ────
    function pollServer() {
        if (document.hidden) return;
        var xhr = new XMLHttpRequest();
        xhr.open('POST', URL_CEK, false);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.send('{}');
        try {
            var res = JSON.parse(xhr.responseText);
            if (res && res.valid === false) {
                doLogout();
            }
        } catch (e) { /* ignore */ }
    }

    // ── logout ──────────────────────────────────────────────────────────
    var logoutTimer = null;   // handle setTimeout doLogout, bisa dibatalkan

    function doLogout() {
        if (logoutPending) return;   // sudah berjalan, jangan double-fire
        logoutPending = true;

        stopCountdown();
        hideWarn();

        // SweetAlert2 (global-nya `Sweetalert2` dari UMD bundle di layout.php),
        // fallback ke alert native.
        var wait = 200;
        if (!alerted) {
            alerted = true;
            var sw = window.Sweetalert2 || window.Swal;
            if (sw) {
                // UMD bundle SweetAlert2 di layout.php me-load sebagai
                // window.Sweetalert2 (fallback window.Swal untuk versi
                // lama yang expose nama itu).
                wait = 2500;
                sw.fire({
                    title: 'Sesi berakhir',
                    text:  'Sesi Anda berakhir karena tidak ada aktivitas. Silakan login ulang.',
                    icon:  'warning',
                    timer: 2000,
                    showConfirmButton: false,
                    allowOutsideClick: false
                });
            } else {
                wait = 2000;
                alert('Sesi Anda berakhir karena tidak ada aktivitas. Silakan login ulang.');
            }
        }

        // Simpan handle-nya agar cancelLogout() bisa membatalkan
        // redirect-nya (mis. user sempat klik "Tetap Login" sebelum
        // timer ini jalan).
        logoutTimer = setTimeout(function () {
            logoutTimer = null;
            // Navigate to the client's /keluar (same-origin). It revokes the
            // SSO tokens server-side then 302-redirects to SSO login.
            // Kita tidak pakai XHR karena redirect-nya cross-origin ke SSO
            // (akan memicu CORS preflight yang gagal).
            window.location.href = URL_KELUAR;
        }, wait);
    }

    /**
     * Batalkan logout yang ter-schedule (dipanggil dari "Tetap Login").
     * - stop timer window.location.href = /keluar
     * - reset logoutPending & alerted supaya bisa logout lagi bila perlu
     * - stop countdown
     * - tutup dialog idle yang terbuka
     */
    function cancelLogout() {
        if (logoutTimer) {
            clearTimeout(logoutTimer);
            logoutTimer = null;
        }
        logoutPending = false;
        alerted = false;
        stopCountdown();
        hideWarn();
    }

    // ── init ────────────────────────────────────────────────────────────
    setInterval(checkIdle, 5000);
    setInterval(pollServer, POLL_INTERVAL);

    // Saat tab kembali visible, langsung cek idle — TAPI jangan reset
    // lastActivity. Idle diukur dari interaksi nyata (klik/ketik/scroll/
    // touch), bukan dari "tab terlihat lagi". Kembali ke tab tanpa
    // interaksi tidak boleh dianggap aktif.
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
            checkIdle();
        }
    });
})();
