import { useEffect, useState, type FormEvent } from 'react';
import type { Language } from '@shasha/shared';
import { normalizeEmail, validEmail, validOtp, otpRequestFailure, OTP_RESEND_DELAY_MS } from '@shasha/shared';
import { configured, googleEnabled, supabase, turnstileSiteKey } from './auth';
import type { CopyKey, Translator } from './i18n';
import { Icon, Notice } from './ui';
import { Turnstile } from './Turnstile';

export function SignIn({ lang, t, online }: { lang: Language; t: Translator; online: boolean }) {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [otp, setOtp] = useState('');
  const [token, setToken] = useState('');
  const [challengeVersion, setChallengeVersion] = useState(0);
  const [error, setError] = useState<CopyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const cooling = remaining > 0;

  function freshChallenge() {
    setToken('');
    setChallengeVersion(version => version + 1);
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const address = normalizeEmail(sentTo || email);
    if (!supabase || !online || !validEmail(address) || !token || busy || cooling) return;
    setBusy(true);
    setError(null);
    try {
      const result = await supabase.auth.signInWithOtp({
        email: address,
        options: { shouldCreateUser: true, captchaToken: token },
      });
      if (result.error) throw result.error;
      setSentTo(address);
      setOtp('');
      setResendAt(Date.now() + OTP_RESEND_DELAY_MS);
    } catch (cause) {
      const failure = otpRequestFailure(cause);
      setError(failure);
      if (failure === 'rateLimited') setResendAt(Date.now() + OTP_RESEND_DELAY_MS);
    } finally {
      freshChallenge();
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !online || !validOtp(otp) || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await supabase.auth.verifyOtp({ email: sentTo, token: otp, type: 'email' });
      if (result.error) throw result.error;
    } catch {
      setError('verifyError');
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    if (!supabase || busy || !online || !googleEnabled) return;
    setBusy(true);
    setError(null);
    try {
      const result = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } });
      if (result.error) throw result.error;
    } catch {
      setError('oauthError');
      setBusy(false);
    }
  }

  const disabled = !configured || !online || busy;

  return (
    <main className="signin-shell">
      <aside className="intro-panel" aria-labelledby="main-title">
        <div className="intro-copy">
          <span className="secure-badge"><Icon name="shield" size={17} />{t('secure')}</span>
          <h1 id="main-title">{t('tagline')}</h1>
          <p>{t('intro')}</p>
        </div>

        <div className="hero-preview" aria-hidden="true">
          <div className="hero-window">
            <div className="hero-window-bar"><span /><span /><span /><small>{t('screenshotsTitle')}</small></div>
            <div className="hero-scene"><i /><b /></div>
          </div>
          <div className="hero-note">
            <span className="hero-note-icon"><Icon name="text" size={18} /></span>
            <div><strong>{t('clipboardTitle')}</strong><i /><i /></div>
          </div>
        </div>

        <ul className="hero-points">
          <li><Icon name="check" size={16} />{t('heroPoint1')}</li>
          <li><Icon name="check" size={16} />{t('heroPoint2')}</li>
          <li><Icon name="check" size={16} />{t('heroPoint3')}</li>
        </ul>
      </aside>

      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-content">
          <div className="auth-step" aria-hidden="true">
            <span className={sentTo ? 'done' : 'active'}>1</span>
            <i className={sentTo ? 'done' : ''} />
            <span className={sentTo ? 'active' : ''}>2</span>
          </div>
          <div className="auth-heading">
            <h2 id="auth-title">{sentTo ? t('codeTitle') : t('welcome')}</h2>
            <p>{sentTo ? <>{t('codeHint')} <b dir="ltr">{sentTo}</b>.</> : t('signInHint')}</p>
          </div>

          {!configured && <Notice><strong>{t('setupTitle')}</strong><br />{t('setupHint')}</Notice>}
          {!online && <Notice kind="error">{t('offline')}</Notice>}
          {error && <Notice kind="error">{t(error)}</Notice>}

          {sentTo ? (
            <>
              <form onSubmit={verify} className="auth-form">
                <label htmlFor="otp">{t('code')}</label>
                <input
                  id="otp"
                  className="otp"
                  dir="ltr"
                  type="text"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoFocus
                  value={otp}
                  onChange={event => setOtp(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  disabled={disabled}
                />
                <button type="submit" className="button primary wide" disabled={disabled || !validOtp(otp)}>
                  {busy ? t('loading') : t('verify')}
                </button>
              </form>
              <div className="otp-actions">
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => { setSentTo(''); setOtp(''); setError(null); freshChallenge(); }}
                >
                  {t('changeEmail')}
                </button>
                {cooling ? (
                  <span className="muted">{t('resendIn', { seconds: remaining })}</span>
                ) : (
                  <div className="resend-box">
                    <Turnstile
                      key={challengeVersion}
                      siteKey={turnstileSiteKey}
                      lang={lang}
                      onToken={value => { setToken(value); if (value) setError(null); }}
                      onError={() => setError('challengeFailed')}
                    />
                    <button type="button" className="text-button" disabled={disabled || !token} onClick={() => void send()}>
                      {t('resend')}
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <form onSubmit={send} className="auth-form">
                <label htmlFor="email">{t('email')}</label>
                <input
                  id="email"
                  dir="ltr"
                  type="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  maxLength={254}
                  required
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  disabled={disabled}
                />
                {configured && (
                  <>
                    <p className="captcha-hint">{t('challenge')}</p>
                    <Turnstile
                      key={challengeVersion}
                      siteKey={turnstileSiteKey}
                      lang={lang}
                      onToken={value => { setToken(value); if (value) setError(null); }}
                      onError={() => setError('challengeFailed')}
                    />
                  </>
                )}
                <button type="submit" className="button primary wide" disabled={disabled || !validEmail(normalizeEmail(email)) || !token || cooling}>
                  {busy ? t('loading') : t('send')}
                </button>
              </form>
              {configured && (
                <div className="otp-actions">
                  <button
                    type="button"
                    className="text-button"
                    disabled={disabled || !validEmail(normalizeEmail(email))}
                    onClick={() => { setSentTo(normalizeEmail(email)); setOtp(''); setError(null); freshChallenge(); }}
                  >
                    {t('existingCode')}
                  </button>
                  {cooling && <span className="muted">{t('resendIn', { seconds: remaining })}</span>}
                </div>
              )}
              {configured && googleEnabled && (
                <>
                  <div className="divider"><span>{t('email')}</span></div>
                  <button type="button" className="button secondary wide" disabled={disabled} onClick={() => void google()}>
                    <span className="google-letter" aria-hidden="true">G</span>{t('google')}
                  </button>
                </>
              )}
            </>
          )}

          <p className="privacy-note"><Icon name="lock" size={14} />{t('privacyNote')}</p>
        </div>
      </section>
    </main>
  );
}
