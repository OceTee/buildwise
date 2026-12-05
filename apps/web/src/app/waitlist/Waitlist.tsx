'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  NIGERIAN_STATES, WAITLIST_BUILDING_TYPES, WAITLIST_CHANNELS, WAITLIST_COUNTRIES, WAITLIST_LAND, WAITLIST_OFFERS, WAITLIST_PLAN, WAITLIST_START,
  type WaitlistRole,
} from '@bw/domain';
import { ApiFailure, call } from '@/lib/client';

/**
 * The waitlist page (ported from the launch pack's waitlist.html, same copy and behaviour). The form posts to our own
 * API through the site's proxy; the server keeps the sign-up and forwards it to the owner's Google Sheet. The
 * browser never talks to Google.
 */

const ROLES: { value: WaitlistRole; label: string }[] = [
  { value: 'builder', label: 'Planning to build' },
  { value: 'materials', label: 'Selling building materials' },
  { value: 'plant', label: 'Offering plant hire' },
  { value: 'trade', label: 'A tradesperson' },
  { value: 'professional', label: 'An architect, engineer or surveyor' },
];

function Tick() {
  return <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 9.5l4 4 8-9" fill="none" stroke="var(--wl-brand)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Chips({ name, items }: { name: string; items: readonly string[] }) {
  return (
    <div className="wl-chips">
      {items.map((v, i) => <label key={v} className="wl-chip"><input type="checkbox" name={name} id={`${name}-${i}`} value={v} /><span>{v}</span></label>)}
    </div>
  );
}

export function Waitlist() {
  const [role, setRole] = useState<WaitlistRole>('builder');
  const [country, setCountry] = useState<string>('Nigeria');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ seller: boolean } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState('https://kolenest.vercel.app/waitlist');
  const formRef = useRef<HTMLFormElement>(null);
  const thanksRef = useRef<HTMLDivElement>(null);
  const seller = role !== 'builder';
  const nigeria = country === 'Nigeria';

  useEffect(() => { setShareUrl(`${window.location.origin}/waitlist`); }, []);
  useEffect(() => { if (done) thanksRef.current?.scrollIntoView({ block: 'center' }); }, [done]);

  const pick = (r: WaitlistRole) => () => setRole(r);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null); setStatus(null);
    const f = new FormData(e.currentTarget);
    const val = (k: string) => String(f.get(k) ?? '').trim();
    const vals = (k: string) => f.getAll(k).map(String);
    const name = val('name');
    const phone = val('phone').replace(/[^\d+]/g, '');
    const fail = (m: string) => setError(m);
    if (name.length < 2) return fail('Please enter your name.');
    if (phone.replace(/\D/g, '').length < 10) return fail('Please enter a WhatsApp number we can reach.');
    const email = val('email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('That email address does not look right.');
    const countryName = country === 'Other' ? val('countryOther') : country;
    if (countryName.length < 2) return fail('Please type your country.');
    if (nigeria && !val('state')) return fail('Please choose your state.');
    if (!nigeria && !val('town')) return fail('Please enter your town or city.');
    if (seller && !val('business')) return fail('Please enter your business name.');
    if (seller && !vals('offers').length) return fail('Please tick at least one thing you offer.');
    if (f.get('consent') !== 'on') return fail('Please tick the box so we can contact you.');

    const data = {
      role, name, phone, email, country: countryName, state: nigeria ? val('state') : '', town: val('town'),
      building: seller ? [] : vals('building'), land: seller ? '' : val('land'), start: seller ? '' : val('start'), plan: seller ? '' : val('plan'),
      business: seller ? val('business') : '', offers: seller ? vals('offers') : [], areas: seller ? val('areas') : '', channels: seller ? vals('channels') : [],
      heard: val('heard'), website: String(f.get('website') ?? ''), consent: true,
      page: window.location.href, referrer: document.referrer || '',
    };
    setSending(true); setStatus({ text: 'Sending…' });
    try {
      await call('/v1/waitlist', { body: data });
      setStatus(null);
      setDone({ seller });
    } catch (err) {
      setStatus(null);
      if (err instanceof ApiFailure && (err.status === 400 || err.status === 429)) setError(err.fieldErrors[0]?.message ?? err.message);
      else setStatus({ text: 'That did not send. Check your connection and try again.', bad: true });
    } finally {
      setSending(false);
    }
  };

  const again = () => {
    formRef.current?.reset();
    setRole('builder'); setCountry('Nigeria'); setCopied(null); setDone(null);
    requestAnimationFrame(() => (document.getElementById('f-name') as HTMLInputElement | null)?.focus());
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(shareUrl); setCopied('Link copied'); } catch { setCopied(shareUrl); }
  };
  const wa = `https://wa.me/?text=${encodeURIComponent(`See your house in 3D before you build, with the materials and sellers near you. Join the Kọ́léNest waitlist: ${shareUrl}`)}`;
  const offers = seller ? WAITLIST_OFFERS[role as Exclude<WaitlistRole, 'builder'>] : null;

  return (
    <>
      <div className="wl-top">
        <div className="wl-wrap">
          <nav aria-label="On this page">
            <a className="wl-link" href="#how">How it works</a>
            <a className="wl-link" href="#sellers">For sellers</a>
            <a className="wl-link" href="#faq">Questions</a>
            <a className="wl-btn wl-btn-brand" href="#join">Join the waitlist</a>
          </nav>
        </div>
      </div>

      <section className="wl-band wl-hero">
        <div className="wl-wrap">
          <div className="wl-hero-head">
            <div>
              <h1>See your house before you build it</h1>
            </div>
            <div>
              <p className="wl-lede">Give Kọ́léNest your plot and what you want to build. It shows you designs in 3D, the materials you will need, what they cost, and the sellers near you who stock them. Already paid for a plan? Upload it and walk through it.</p>
              <div className="wl-acts">
                <a className="wl-btn wl-btn-brand" href="#join" onClick={pick('builder')}>I&apos;m planning to build</a>
                <a className="wl-btn wl-btn-ghost" href="#join" onClick={pick('materials')}>I sell materials or services</a>
              </div>
              <p className="wl-beta">The public beta is open now at <Link href="/build">kolenest.vercel.app</Link>.</p>
            </div>
          </div>
          <div className="wl-screens">
            <figure className="wl-screen">
              <div className="wl-shot"><img src="/waitlist/plot-3d.jpg" alt="A 100 by 100 foot plot drawn to scale in 3D, with its road frontage and setback line" width={900} height={657} /></div>
              <figcaption><strong>Your plot, to scale</strong><span>Type the width and depth and your land appears in 3D, with the setbacks marked.</span></figcaption>
            </figure>
            <figure className="wl-screen wl-drawing">
              <div className="wl-shot"><img src="/waitlist/plans.jpg" alt="Ground and first floor plans of a four-bedroom house drawn by Kọ́léNest" width={720} height={594} /></div>
              <figcaption><strong>Designs drawn for your land</strong><span>Floor plans for the rooms you choose, which you can open in 3D and change.</span></figcaption>
            </figure>
            <figure className="wl-screen">
              <div className="wl-shot"><img src="/waitlist/placing.jpg" alt="A building footprint being placed on a plot beside the street, with parking at the front" width={900} height={692} loading="lazy" /></div>
              <figcaption><strong>Placed where you want it</strong><span>Move the building on your plot and see its floor area and rough cost change.</span></figcaption>
            </figure>
          </div>
          <p className="wl-note">Screens from the public beta. Prices in the beta use sample market data.</p>
        </div>
      </section>

      <section className="wl-band" id="how">
        <div className="wl-wrap">
          <div className="wl-how-head">
            <h2>From land to a list you can shop with</h2>
            <p>Kọ́léNest is the bridge between owning land and starting to build. You stay in charge of the build; it does the planning and the arithmetic.</p>
          </div>
          <ol className="wl-steps">
            <li><span className="wl-n">1</span><h3>Start with your land</h3><p>Pick a bungalow, duplex, flats, a plaza, a school or a church. Give the plot size and town.</p><span className="wl-tag">Free</span></li>
            <li><span className="wl-n">2</span><h3>See it in 3D</h3><p>Compare different designs, or upload a plan you already have, then walk around it and change rooms.</p><span className="wl-tag">Free</span></li>
            <li><span className="wl-n">3</span><h3>Know what you need</h3><p>Blocks, cement, rods, roofing, doors and more, with quantities and current prices in your area.</p><span className="wl-tag">Rough cost free, full list paid</span></li>
            <li><span className="wl-n">4</span><h3>Buy from people near you</h3><p>Every item links to sellers who stock it. Add a bricklayer, engineer or architect if you want one.</p><span className="wl-tag">You pay sellers directly</span></li>
          </ol>
        </div>
      </section>

      <section className="wl-band wl-two" id="sellers">
        <div className="wl-wrap">
          <div className="wl-cols">
            <div className="wl-card">
              <h2>For people building</h2>
              <p className="wl-who">Families, landlords, people abroad building at home, churches, schools and small businesses.</p>
              <ul>
                <li>See real options for your plot before paying anyone to draw.</li>
                <li>Know the quantities, so nobody can inflate your materials.</li>
                <li>Compare prices from sellers in your own area.</li>
                <li>Find vetted tradespeople and licensed professionals when you need them.</li>
              </ul>
              <a className="wl-btn wl-btn-brand" href="#join" onClick={pick('builder')}>Join as a builder</a>
            </div>
            <div className="wl-card">
              <h2>For sellers and professionals</h2>
              <p className="wl-who">Building materials dealers, plant hire, tradespeople, architects, engineers and quantity surveyors.</p>
              <ul>
                <li>Buyers reach you with an exact list: how many bags, rods and sheets they need.</li>
                <li>You are shown to people building in the areas you serve.</li>
                <li>Listing is free. Buyers pay you directly, as they do today.</li>
                <li>List your real products now, free, and be there with a Founding seller tag when buyers arrive.</li>
              </ul>
              <a className="wl-btn wl-btn-brand" href="#join" onClick={pick('materials')}>Join as a seller</a>
            </div>
          </div>
        </div>
      </section>

      <section className="wl-band" id="join">
        <div className="wl-wrap wl-join-grid">
          <div className="wl-join-side">
            <h2>Join the waitlist</h2>
            <p>Wherever you are, tell us whether you are building or selling. We will message you on WhatsApp when the full app opens, and sellers can list their products before buyers arrive.</p>
            <div className="wl-promise">
              <div><Tick /><span>It takes about a minute.</span></div>
              <div><Tick /><span>Your details are never sold or shared with sellers without your say.</span></div>
              <div><Tick /><span>Ask to be removed at any time.</span></div>
            </div>
          </div>

          <div>
            <form className="wl-form" ref={formRef} noValidate onSubmit={submit} hidden={!!done}>
              <fieldset>
                <legend>I am</legend>
                <div className="wl-seg">
                  {ROLES.map((r) => (
                    <label key={r.value}><input type="radio" name="role" value={r.value} checked={role === r.value} onChange={() => setRole(r.value)} /><span>{r.label}</span></label>
                  ))}
                </div>
              </fieldset>

              <div className="wl-row">
                <div className="wl-field"><label className="wl-lab" htmlFor="f-name">Full name</label><input type="text" id="f-name" name="name" autoComplete="name" required maxLength={120} /></div>
                <div className="wl-field"><label className="wl-lab" htmlFor="f-phone">WhatsApp number</label><input type="tel" id="f-phone" name="phone" autoComplete="tel" inputMode="tel" placeholder={nigeria ? '0803 000 0000' : 'With your country code, e.g. +44 7700 900123'} required maxLength={30} /></div>
              </div>
              <div className="wl-field"><label className="wl-lab" htmlFor="f-email">Email <span className="wl-opt">(optional)</span></label><input type="email" id="f-email" name="email" autoComplete="email" maxLength={120} /></div>
              <div className="wl-row">
                <div className="wl-field"><label className="wl-lab" htmlFor="f-country">Country</label>
                  <select id="f-country" name="country" autoComplete="country-name" required value={country} onChange={(e) => setCountry(e.target.value)}>
                    {WAITLIST_COUNTRIES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                {nigeria ? (
                  <div className="wl-field"><label className="wl-lab" htmlFor="f-state">State</label>
                    <select id="f-state" name="state" defaultValue=""><option value="">Choose your state</option>{NIGERIAN_STATES.map((s) => <option key={s}>{s}</option>)}</select>
                  </div>
                ) : country === 'Other' ? (
                  <div className="wl-field"><label className="wl-lab" htmlFor="f-country-other">Which country?</label><input type="text" id="f-country-other" name="countryOther" autoComplete="country-name" maxLength={60} /></div>
                ) : null}
              </div>
              <div className="wl-field"><label className="wl-lab" htmlFor="f-town">Town or city</label><input type="text" id="f-town" name="town" placeholder="e.g. Ikorodu, Gwarinpa, Bodija" maxLength={80} /></div>

              {!seller ? (
                <div className="wl-field" style={{ gap: 20 }}>
                  <fieldset><legend>What are you building?</legend><Chips name="building" items={WAITLIST_BUILDING_TYPES} /></fieldset>
                  <div className="wl-row">
                    <div className="wl-field"><label className="wl-lab" htmlFor="f-land">Your land</label><select id="f-land" name="land" defaultValue=""><option value="">Choose one</option>{WAITLIST_LAND.map((v) => <option key={v}>{v}</option>)}</select></div>
                    <div className="wl-field"><label className="wl-lab" htmlFor="f-start">When do you plan to start?</label><select id="f-start" name="start" defaultValue=""><option value="">Choose one</option>{WAITLIST_START.map((v) => <option key={v}>{v}</option>)}</select></div>
                  </div>
                  <div className="wl-field"><label className="wl-lab" htmlFor="f-plan">Do you have a plan already?</label><select id="f-plan" name="plan" defaultValue=""><option value="">Choose one</option>{WAITLIST_PLAN.map((v) => <option key={v}>{v}</option>)}</select></div>
                </div>
              ) : (
                <div className="wl-field" style={{ gap: 20 }}>
                  <div className="wl-field"><label className="wl-lab" htmlFor="f-biz">Business name <span className="wl-opt">(or your name if you work alone)</span></label><input type="text" id="f-biz" name="business" autoComplete="organization" maxLength={160} /></div>
                  <fieldset key={role}><legend>{offers!.legend}</legend><Chips name="offers" items={offers!.items} /></fieldset>
                  <div className="wl-field"><label className="wl-lab" htmlFor="f-areas">Areas you serve</label><input type="text" id="f-areas" name="areas" placeholder="e.g. Ikorodu, Ikeja and Lekki" maxLength={300} /></div>
                  <fieldset><legend>Where do buyers find you now? <span className="wl-opt">(optional)</span></legend><Chips name="channels" items={WAITLIST_CHANNELS} /></fieldset>
                </div>
              )}

              <div className="wl-field"><label className="wl-lab" htmlFor="f-heard">How did you hear about Kọ́léNest? <span className="wl-opt">(optional)</span></label><input type="text" id="f-heard" name="heard" maxLength={200} /></div>
              <div className="wl-hp" aria-hidden="true"><label htmlFor="f-web">Website</label><input type="text" id="f-web" name="website" tabIndex={-1} autoComplete="off" /></div>

              <label className="wl-consent" htmlFor="f-consent"><input type="checkbox" id="f-consent" name="consent" /><span>Kọ́léNest may contact me on WhatsApp, by phone or by email about the launch. I have read the <Link href="/privacy">privacy notice</Link>.</span></label>

              {error && <p className="wl-err" role="alert">{error}</p>}
              <div className="wl-submit">
                <button className="wl-btn wl-btn-brand" type="submit" disabled={sending}>Join the waitlist</button>
                <span className={`wl-status${status?.bad ? ' wl-bad' : ''}`} aria-live="polite">{status?.text ?? ''}</span>
              </div>
            </form>

            {done && (
              <div className="wl-thanks" ref={thanksRef} tabIndex={-1}>
                <h3>You&apos;re on the list</h3>
                <p>{done.seller
                  ? 'You can list your real products now, free, so buyers find you from day one. We will also message you on WhatsApp to help set up your listing.'
                  : 'We will message you on WhatsApp when Kọ́léNest opens in your area.'}</p>
                <p>Know someone building, or a seller who should be on Kọ́léNest? Send them this page.</p>
                {done.seller && <p><Link className="wl-btn wl-btn-brand" href="/post">List your products now, free</Link></p>}
                <div className="wl-acts">
                  <a className="wl-btn wl-btn-line" href={wa} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
                  <button className="wl-btn wl-btn-line" type="button" onClick={copy}>{copied ?? 'Copy link'}</button>
                  <button className="wl-btn wl-btn-line" type="button" onClick={again}>Add another person</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="wl-band wl-faq" id="faq">
        <div className="wl-wrap wl-faq-grid">
          <h2>Questions</h2>
          <div>
            <details><summary>What will it cost me to use?</summary><p>Seeing designs, walking through them in 3D and a rough cost are free. The full materials list, with exact quantities and local prices, will be a small one-off fee per project. Prices will be published before launch.</p></details>
            <details><summary>Does Kọ́léNest replace an architect or engineer?</summary><p>No. Kọ́léNest makes concept designs to help you plan and budget. Building approval needs drawings stamped by licensed professionals, and you can find them on Kọ́léNest.</p></details>
            <details><summary>Do you take payment for materials?</summary><p>No. You pay sellers directly. Always inspect goods before you pay.</p></details>
            <details><summary>I&apos;m a seller. What does it cost me?</summary><p>Listing is free, and you can list your products now, before launch. Buyers contact you and pay you directly. Founding sellers will hear first about optional tools for getting more orders.</p></details>
            <details><summary>I live outside Nigeria. Can I join?</summary><p>Yes. Many people build at home from abroad. Join the waitlist and you can design, see costs and find sellers in the town where you are building.</p></details>
            <details><summary>Can I upload a plan I already paid for?</summary><p>Yes. Upload the drawing and Kọ́léNest rebuilds it in 3D and works out the materials it needs.</p></details>
            <details><summary>When does the full app open?</summary><p>The public beta is open now. The waitlist hears first when the marketplace opens to buyers and sellers in each area.</p></details>
            <details><summary>What happens to my details?</summary><p>They are used only to contact you about Kọ́léNest. They are never sold. To be removed, message us through the <Link href="/contact">contact page</Link>.</p></details>
          </div>
        </div>
      </section>

      <footer className="wl-band wl-foot">
        <div className="wl-wrap">
          <Link className="wl-mark" href="/"><b>KN</b>Kọ́léNest</Link>
          <nav aria-label="Waitlist links"><Link href="/build">Try the beta</Link><Link href="/contact">Contact</Link><Link href="/privacy">Privacy</Link></nav>
          <p>Founded by Timothy Oladoja. Built in Nigeria.</p>
        </div>
      </footer>
    </>
  );
}
