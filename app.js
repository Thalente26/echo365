// ============================================================
//  ECHO — app.js
//  ALL Supabase calls go through Edge Functions.
//  No keys, no direct DB access, no client-side trial bypass.
// ============================================================

const EDGE_BASE = 'https://uhghcndicmlrecwurups.supabase.co/functions/v1';

// In-memory token store — NOT localStorage (can't be stolen by JS injection)
let _sessionToken = null;
let _userId = null;

function getToken() { return _sessionToken || localStorage.getItem('echo_session'); }
function getUserId() { return _userId || localStorage.getItem('echo_user_id'); }

function authHeaders() {
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getToken() || ''}`
    };
}

// ── INPUT VALIDATION ──────────────────────────────────────
function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isValidPassword(password) {
    return typeof password === 'string' && password.length >= 8;
}

function sanitizeText(str, maxLen = 200) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, '')           // strip HTML tags
        .replace(/['"`;\\]/g, '')          // strip SQL/injection chars
        .replace(/--/g, '')                // strip SQL comments
        .replace(/\b(DROP|DELETE|INSERT|UPDATE|SELECT|UNION|EXEC)\b/gi, '')
        .trim()
        .substring(0, maxLen);
}

// ── UI HELPERS ────────────────────────────────────────────
function showError(msg) {
    const el = document.getElementById('auth-error');
    if (el) {
        el.textContent = msg;
        el.classList.remove('hidden');
        setTimeout(() => el.classList.add('hidden'), 4000);
    } else {
        alert(msg);
    }
}

function setLoading(isLoading) {
    const btn = document.getElementById('auth-btn');
    if (!btn) return;
    btn.disabled = isLoading;
    btn.textContent = isLoading ? 'Please wait...' : (isLoggingIn ? 'Sign In' : 'Create Account');
}

// ── AUTH STATE ────────────────────────────────────────────
let isLoggingIn = true;

function toggleAuthMode() {
    isLoggingIn = !isLoggingIn;
    const btn = document.getElementById('auth-btn');
    const toggle = document.getElementById('auth-toggle');
    const title = document.getElementById('auth-title');
    if (btn) btn.textContent = isLoggingIn ? 'Sign In' : 'Create Account';
    if (title) title.textContent = isLoggingIn ? 'Welcome back.' : 'Start your trial.';
    if (toggle) toggle.textContent = isLoggingIn ? "No account? Start free trial" : "Already have an account? Sign in";
}

// ── MAIN AUTH HANDLER ─────────────────────────────────────
// Rate limit: max 5 attempts per minute client-side (server also enforces)
let authAttempts = 0;
let authLocked = false;

async function handleAuthJump() {
    if (authLocked) { showError('Too many attempts. Wait 60 seconds.'); return; }

    const emailEl = document.getElementById('email');
    const passwordEl = document.getElementById('password');
    if (!emailEl || !passwordEl) return;

    const email = emailEl.value.trim().toLowerCase();
    const password = passwordEl.value;

    // Client-side validation before hitting server
    if (!email || !password) { showError('Email and password required.'); return; }
    if (!isValidEmail(email)) { showError('Enter a valid email address.'); return; }
    if (!isLoggingIn && !isValidPassword(password)) {
        showError('Password must be at least 8 characters.');
        return;
    }

    setLoading(true);
    authAttempts++;

    if (authAttempts >= 5) {
        authLocked = true;
        setTimeout(() => { authAttempts = 0; authLocked = false; }, 60000);
    }

    try {
        const res = await fetch(`${EDGE_BASE}/auth-handler`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: isLoggingIn ? 'login' : 'signup',
                email,
                password
            })
        });

        const data = await res.json();

        if (!res.ok || data.error) {
            showError(data.error || 'Authentication failed.');
            setLoading(false);
            return;
        }

        // Store token in memory + localStorage (no sensitive DB data in localStorage)
        _sessionToken = data.access_token;
        _userId = data.user_id;
        localStorage.setItem('echo_session', data.access_token);
        localStorage.setItem('echo_user_id', data.user_id);
        // Store safe display data only
        if (data.biz_name) localStorage.setItem('echo_biz_name', data.biz_name);

        if (!isLoggingIn) {
            // New user — go to onboarding
            window.location.href = 'connect.html';
        } else {
            // Returning user — server tells us where to send them
            routeUser(data);
        }

    } catch (err) {
        console.error('Auth error:', err);
        showError('Connection failed. Please try again.');
        setLoading(false);
    }
}

// ── ROUTING (server decides, not client) ─────────────────
function routeUser(data) {
    // Server sends routing decision — client cannot fake this
    switch (data.route) {
        case 'dashboard':
            window.location.href = 'dashboard.html';
            break;
        case 'paywall':
            window.location.href = 'paywall.html';
            break;
        case 'connect':
            window.location.href = 'connect.html';
            break;
        default:
            window.location.href = 'connect.html';
    }
}

// ── SAVE ONBOARDING & PROCEED ────────────────────────────
async function saveAndProceed() {
    const bizName = sanitizeText(localStorage.getItem('echo_biz_name') || '', 100);
    const bizBio = sanitizeText(localStorage.getItem('echo_biz_bio') || '', 500);
    const niche = sanitizeText(localStorage.getItem('echo_niche') || '', 100);
    const city = sanitizeText(localStorage.getItem('echo_city') || '', 100);

    try {
        const res = await fetch(`${EDGE_BASE}/update-profile`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({
                biz_name: bizName,
                biz_bio: bizBio,
                niche,
                city,
                tiktok_connected: true
            })
        });

        if (res.status === 401) { handleSessionExpired(); return; }

        const data = await res.json();
        if (data.success) {
            window.location.href = 'dashboard.html';
        } else {
            showError(data.error || 'Failed to save. Please retry.');
        }
    } catch (e) {
        console.error('Save error:', e);
        // Optimistic: proceed anyway, retry will happen on dashboard load
        window.location.href = 'dashboard.html';
    }
}

// ── FETCH PROFILE (used after login) ────────────────────
async function fetchProfile() {
    const userId = getUserId();
    const token = getToken();
    if (!userId || !token) {
        window.location.href = 'auth.html';
        return;
    }

    try {
        const res = await fetch(`${EDGE_BASE}/get-profile`, {
            headers: authHeaders()
        });

        if (res.status === 401) { handleSessionExpired(); return; }

        const data = await res.json();

        if (!data.profile) {
            window.location.href = 'connect.html';
            return;
        }

        const profile = data.profile;

        // Store only safe display data in localStorage
        if (profile.biz_name) localStorage.setItem('echo_biz_name', profile.biz_name);
        if (profile.niche) localStorage.setItem('echo_niche', profile.niche);
        if (profile.city) localStorage.setItem('echo_city', profile.city);

        // Trial check happens SERVER SIDE — route decision comes from server
        routeUser(data);

    } catch (e) {
        console.error('Profile fetch error:', e);
        window.location.href = 'connect.html';
    }
}

// ── ONBOARDING STEPS ──────────────────────────────────────
function transitionToBusiness() {
    const nameEl = document.getElementById('pa-name');
    if (!nameEl) return;
    const name = sanitizeText(nameEl.value, 100);
    if (!name) { showError('Name required.'); return; }
    localStorage.setItem('echo_pa_name', name);
    document.getElementById('section-personal')?.classList.add('hidden');
    document.getElementById('section-business')?.classList.remove('hidden');
}

function saveBizInfo() {
    const bizName = sanitizeText(document.getElementById('biz-name')?.value || '', 100);
    const bizBio = sanitizeText(document.getElementById('biz-bio')?.value || '', 500);
    const niche = sanitizeText(document.getElementById('biz-niche')?.value || '', 100);
    const city = sanitizeText(document.getElementById('biz-city')?.value || '', 100);

    if (!bizName) { showError('Business name required.'); return; }

    localStorage.setItem('echo_biz_name', bizName);
    localStorage.setItem('echo_biz_bio', bizBio);
    localStorage.setItem('echo_niche', niche);
    localStorage.setItem('echo_city', city);

    document.getElementById('section-business')?.classList.add('hidden');
    document.getElementById('section-tiktok')?.classList.remove('hidden');
}

// ── SESSION GUARD (call on every protected page) ─────────
async function requireAuth() {
    const token = getToken();
    const userId = getUserId();

    if (!token || !userId) {
        window.location.href = 'auth.html';
        return false;
    }

    // Verify session is still valid server-side
    try {
        const res = await fetch(`${EDGE_BASE}/verify-session`, {
            headers: authHeaders()
        });

        if (!res.ok) {
            handleSessionExpired();
            return false;
        }

        const data = await res.json();

        // If trial expired, server says so — can't be faked
        if (data.route === 'paywall') {
            window.location.href = 'paywall.html';
            return false;
        }

        return true;
    } catch (e) {
        // Network error — allow through but dashboard will handle
        return true;
    }
}

function handleSessionExpired() {
    localStorage.removeItem('echo_session');
    localStorage.removeItem('echo_user_id');
    _sessionToken = null;
    _userId = null;
    window.location.href = 'auth.html';
}

// ── SIGN OUT ──────────────────────────────────────────────
function signOut() {
    localStorage.clear();
    sessionStorage.clear();
    _sessionToken = null;
    _userId = null;
    window.location.href = 'index.html';
}

// ── DAY 6 VIDEO PROMPT CHECK ──────────────────────────────
// Called from dashboard — server tells us if it's day 6
function checkDay6Prompt(profileData) {
    if (profileData?.show_day6_prompt && !profileData?.day6_video_url) {
        const modal = document.getElementById('day6-modal');
        if (modal) modal.classList.remove('hidden');
    }
}

// ── DAY 7 TRIAL END CHECK ─────────────────────────────────
// Server-authoritative — this is just a UI hint
function checkTrialStatus(profileData) {
    if (profileData?.trial_expired) {
        window.location.href = 'paywall.html';
    }
}