// ============================================================
//  ECHO — dashboard.js
//  Loaded AFTER app.js (which defines EDGE_BASE, authHeaders,
//  sanitizeText, escapeHTML, signOut, getToken)
//
//  SECURITY:
//  - No Supabase keys
//  - No localStorage plan/trial checks (server decides)
//  - No admin PIN anywhere in this file
//  - All data fetched via authenticated Edge Functions
// ============================================================

// ── ENTRY POINT ───────────────────────────────────────────
// Called by dashboard.html after app.js loads
// dashboard.html's inline <script> handles the session guard
// and calls these functions once session is verified.

// ── MENU TOGGLE ───────────────────────────────────────────
function toggleMenu() {
    document.getElementById('side-menu')?.classList.toggle('active');
    document.getElementById('menu-overlay')?.classList.toggle('active');
}

// ── LOGOUT ────────────────────────────────────────────────
function handleLogout() {
    if (confirm('Disconnecting from Echo. Confirm?')) {
        signOut(); // defined in app.js — clears all storage + redirects
    }
}

// ── TIER RESTRICTIONS (server-authoritative) ─────────────
// plan comes from the server via get-profile, never localStorage
function enforceTierRestrictions(plan) {
    plan = plan || 'trial';

    // Elements that may or may not exist depending on page state
    const whatsappToggle     = document.getElementById('notify-whatsapp-container');
    const behavioralEngine   = document.getElementById('behavioral-mirroring-status');
    const competitorSection  = document.getElementById('competitor-scan-list');
    const upgradeLink        = document.getElementById('upgrade-sidebar-link');
    const tier2El            = document.getElementById('tier-2');
    const tier3El            = document.getElementById('tier-3');
    const tier1Status        = document.getElementById('tier1-status');

    // Reset all locks first
    [tier2El, tier3El].forEach(el => el?.classList.remove('tier-locked'));

    if (plan === 'trial' || plan === 'starter') {
        // Starter: competitor section locked, no WhatsApp, no behavioral engine
        if (whatsappToggle)    whatsappToggle.style.display = 'none';
        if (behavioralEngine)  behavioralEngine.innerHTML =
            '<span class="opacity-30 italic text-[9px]">Upgrade to Pro to unlock</span>';
        if (tier3El)           tier3El.classList.add('tier-locked');
        if (tier1Status)       tier1Status.textContent = plan === 'trial' ? 'Trial Active' : 'Active';
    }

    if (plan === 'basic') {
        // Basic: competitor scan unlocked, still no WhatsApp/behavioral
        if (whatsappToggle)    whatsappToggle.style.display = 'none';
        if (behavioralEngine)  behavioralEngine.innerHTML =
            '<span class="opacity-30 italic text-[9px]">Upgrade to Pro to unlock</span>';
        if (tier3El)           tier3El.classList.add('tier-locked');
    }

    if (plan === 'pro') {
        // Pro: everything unlocked
        if (upgradeLink)       upgradeLink.style.display = 'none';
        if (whatsappToggle)    whatsappToggle.style.display = 'flex';
        if (tier3El) {
            document.getElementById('tier3-label')?.textContent !== undefined &&
            (document.getElementById('tier3-label').textContent = 'Elite Active');
        }
    }
}

// ── ACTIVITY SIMULATION REMOVED ───────────────────────────
// Previously used alert() for daily brief — replaced by:
// 1. Supabase scheduled Edge Function runs at 17:00
// 2. Sends email to user
// 3. Writes to daily_briefs table
// 4. Dashboard reads it via get-daily-brief Edge Function
// No client-side simulation needed or wanted.

// ── ADMIN TRIGGER REMOVED ─────────────────────────────────
// Admin access is ONLY via admin-vault.html with server-verified PIN.
// No hidden click triggers, no base64 PINs, no localStorage flags.
// If you need to access admin, go to: yoursite.com/admin-vault.html

// ── DAY 6 MODAL HELPERS ───────────────────────────────────
// These are called from dashboard.html inline script
// Defined here so they're available globally

function dismissDay6() {
    document.getElementById('day6-modal')?.classList.remove('show');
}

function previewDay6(input) {
    const file = input?.files?.[0];
    if (file) {
        const preview = document.getElementById('day6-preview');
        if (preview) {
            preview.textContent = `Selected: ${escapeHTML(file.name)}`;
            preview.classList.remove('hidden');
        }
    }
}

async function submitDay6Video() {
    const fileInput = document.getElementById('day6-file');
    const file = fileInput?.files?.[0];

    if (!file) { showDashToast('Choose a video first', 'error'); return; }
    if (file.size > 100 * 1024 * 1024) { showDashToast('Max 100MB', 'error'); return; }
    if (!file.type.startsWith('video/')) { showDashToast('Must be a video file', 'error'); return; }

    const btn = document.getElementById('day6-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Uploading...'; }

    try {
        const formData = new FormData();
        formData.append('video', file);
        const res = await fetch(`${EDGE_BASE}/upload-day6-video`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}` },
            body: formData
        });
        const data = await res.json();
        if (data.success) {
            dismissDay6();
            showDashToast('Video submitted — thank you! 🙌', 'success');
        } else {
            showDashToast(data.error || 'Upload failed', 'error');
            if (btn) { btn.disabled = false; btn.textContent = 'Submit'; }
        }
    } catch(e) {
        showDashToast('Upload failed. Check connection.', 'error');
        if (btn) { btn.disabled = false; btn.textContent = 'Submit'; }
    }
}

// ── COMPETITOR MANAGEMENT ─────────────────────────────────
let _competitors = [];

function initCompetitors(list) {
    _competitors = Array.isArray(list) ? list : [];
    renderCompetitorList();
}

function renderCompetitorList() {
    const el = document.getElementById('competitor-list');
    if (!el) return;
    if (_competitors.length === 0) {
        el.innerHTML = '<p class="text-[9px] text-gray-400 italic">No competitors added yet.</p>';
        return;
    }
    el.innerHTML = _competitors.map(h => `
        <div class="flex justify-between items-center bg-black/5 px-3 py-2 rounded-xl">
            <span class="text-[10px] font-bold">${escapeHTML(h)}</span>
            <button onclick="removeCompetitor('${escapeHTML(h)}')"
                class="text-red-400 hover:text-red-600 text-xs font-bold ml-2">✕</button>
        </div>
    `).join('');
}

async function addCompetitor() {
    const input = document.getElementById('new-competitor');
    if (!input) return;
    let handle = (input.value || '').trim().replace(/\s/g, '');
    if (!handle) return;

    // Sanitize
    handle = handle.replace(/<[^>]*>/g,'').replace(/[`\\'"]/g,'').substring(0, 50);
    if (!handle.startsWith('@')) handle = '@' + handle;

    if (_competitors.includes(handle)) { showDashToast('Already added', 'error'); return; }
    if (_competitors.length >= 5) { showDashToast('Max 5 competitors on this plan', 'error'); return; }

    _competitors.push(handle);
    input.value = '';
    renderCompetitorList();

    try {
        const res = await fetch(`${EDGE_BASE}/update-profile`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ competitors: _competitors })
        });
        if (res.status === 401) handleSessionExpired();
        else showDashToast('Competitor added — Echo is now watching them');
    } catch(e) {
        showDashToast('Could not save. Try again.', 'error');
    }
}

async function removeCompetitor(handle) {
    _competitors = _competitors.filter(c => c !== handle);
    renderCompetitorList();
    try {
        await fetch(`${EDGE_BASE}/update-profile`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ competitors: _competitors })
        });
    } catch(e) { /* silent — UI already updated */ }
}

// ── TOAST (dashboard-level) ───────────────────────────────
function showDashToast(msg, type = '') {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = `show${type ? ' ' + type : ''}`;
    setTimeout(() => { t.className = ''; }, 3500);
}

// ── ESCAPE HTML (fallback if app.js not loaded yet) ───────
function escapeHTML(str) {
    return String(str || '')
        .replace(/&/g,'&amp;').replace(/</g,'&lt;')
        .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}