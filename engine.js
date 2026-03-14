// ============================================================
//  ECHO — engine.js
//  CLIENT-SIDE ENGINE SHELL
//
//  This file handles UI state only.
//  The REAL Echo brain lives in Supabase Edge Functions
//  that run on a schedule 24/7 — even when users are offline.
//
//  No Supabase keys. No trial logic. No plan checks.
//  All of that is server-authoritative.
// ============================================================

const EchoEngine = {

    // Current session state — populated from server on init
    state: {
        plan: null,
        trialDay: null,
        trialExpired: false,
        aiEnabled: true,
        userId: null,
        profile: null
    },

    // ── INIT ────────────────────────────────────────────
    // Called on DOMContentLoaded.
    // Verifies session server-side, then updates UI accordingly.
    async init() {
        const token = getToken(); // from app.js
        if (!token) {
            // Not logged in — only redirect if on a protected page
            const publicPages = ['index.html', 'auth.html', 'privacy.html', 'auth-callback.html'];
            const onPublic = publicPages.some(p => window.location.pathname.includes(p));
            if (!onPublic) window.location.href = 'auth.html';
            return;
        }

        try {
            const res = await fetch(`${EDGE_BASE}/verify-session`, {
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
            });

            if (!res.ok) {
                handleSessionExpired(); // from app.js
                return;
            }

            const data = await res.json();

            // Store server-verified state
            this.state.plan        = data.plan || 'trial';
            this.state.trialDay    = data.trial_day;
            this.state.trialExpired = data.trial_expired;
            this.state.aiEnabled   = data.ai_enabled !== false;

            // Route if needed (server decision, not client)
            if (data.route === 'paywall') { window.location.href = 'paywall.html'; return; }
            if (data.route === 'connect') { window.location.href = 'connect.html'; return; }
            if (data.route === 'auth')    { window.location.href = 'auth.html';    return; }

            // Update UI
            this.updateStatusBadge();
            this.applyTierUI(data.plan);
            this.showAIStatus(data.ai_enabled);

        } catch(e) {
            console.error('Echo Engine init failed:', e);
            // Network error — don't redirect, let page handle gracefully
        }
    },

    // ── STATUS BADGE ────────────────────────────────────
    updateStatusBadge() {
        const el = document.getElementById('status-display');
        if (!el) return;

        if (this.state.trialExpired) {
            el.textContent = 'Trial Expired';
            el.style.color = '#ef4444';
        } else if (this.state.trialDay) {
            el.textContent = `Trial — Day ${this.state.trialDay} of 7`;
            if (this.state.trialDay >= 6) el.style.color = '#d97706';
        } else {
            el.textContent = 'Active';
            el.style.color = '';
        }
    },

    // ── TIER UI (cosmetic only — server enforces real limits) ──
    // This just hides/shows UI elements.
    // The Edge Functions check plan server-side before doing anything.
    applyTierUI(plan) {
        plan = plan || 'trial';

        // During trial, show all features (full Pro experience for 7 days)
        const effectivePlan = (plan === 'trial') ? 'pro' : plan;

        if (effectivePlan !== 'pro') {
            // Hide Pro-only UI elements
            document.querySelectorAll('.pro-only').forEach(el => {
                el.style.display = 'none';
            });
            // Lock Pro-only interactive elements (visual only)
            document.querySelectorAll('.pro-lock').forEach(el => {
                el.style.opacity = '0.4';
                el.style.cursor  = 'not-allowed';
                el.style.pointerEvents = 'none';
                const badge = document.createElement('span');
                badge.className = 'text-[8px] font-black text-yellow-600 uppercase ml-2';
                badge.textContent = 'PRO';
                el.appendChild(badge);
            });
        }

        if (effectivePlan === 'starter') {
            document.querySelectorAll('.basic-only, .pro-only').forEach(el => {
                el.style.display = 'none';
            });
        }
    },

    // ── AI STATUS ────────────────────────────────────────
    showAIStatus(enabled) {
        const indicator = document.getElementById('ai-status-indicator');
        if (!indicator) return;
        if (enabled === false) {
            indicator.innerHTML = `
                <div class="w-2 h-2 bg-red-500 rounded-full"></div>
                <span class="text-xs font-bold text-red-500 uppercase">AI Paused</span>`;
        } else {
            indicator.innerHTML = `
                <div class="w-2 h-2 bg-green-500 rounded-full animate-pulse"></div>
                <span class="text-xs font-bold text-green-600 uppercase">Active</span>`;
        }
    },

    // ── FEATURE GATING (UI hint, server enforces) ────────
    // Call this to check if a feature is available on current plan
    // Returns true/false — use for showing upgrade prompts
    canAccess(feature) {
        const plan = this.state.plan;
        const map = {
            'competitor_scan': ['basic', 'pro'],
            'behavioral_engine': ['pro'],
            'whatsapp_notify': ['pro'],
            'unlimited_competitors': ['pro']
        };
        if (plan === 'trial') return true; // Full access during trial
        return (map[feature] || []).includes(plan);
    }
};

// ── AUTO-INIT ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => EchoEngine.init());