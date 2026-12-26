"use client";
import { useRef } from "react";
import { THEMES, BASES, FONTS, RADII, MODES, DEFAULT_THEME, parseTheme, themeCss, tokens, hex, type Theme } from "@site/shared";
import { Submit } from "@/components/submit";
import { saveTheme } from "../actions";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Picks a theme and previews it live by rewriting the page's theme <style>; Save stores it for everyone. */
export function ThemeForm({ current }: { current: Theme }) {
  const form = useRef<HTMLFormElement>(null);
  const preview = () => {
    const el = document.getElementById("site-theme");
    if (el && form.current) el.textContent = themeCss(parseTheme(Object.fromEntries(new FormData(form.current))));
  };
  const isDefault = JSON.stringify(current) === JSON.stringify(DEFAULT_THEME);
  return (
    <form ref={form} action={saveTheme} onChange={preview} className="stack">
      <section className="card stack">
        <h2 style={{ fontSize: 19 }}>Theme color</h2>
        <p className="note" style={{ margin: 0 }}>Buttons, the Add button, links and highlights.</p>
        <div className="swatches" role="radiogroup" aria-label="Theme color">
          {(Object.keys(THEMES) as Theme["theme"][]).map((k) => (
            <label key={k} title={cap(k)}>
              <input type="radio" name="theme" value={k} defaultChecked={current.theme === k} />
              <span style={{ background: hex(tokens({ ...current, theme: k }, false)["blue-2"]) }} />
              <small>{cap(k)}</small>
            </label>))}
        </div>
      </section>

      <section className="card stack">
        <div className="two">
          <div><label htmlFor="th-base">Base color (the greys)</label>
            <select id="th-base" name="base" defaultValue={current.base}>{Object.keys(BASES).map((k) => <option key={k} value={k}>{cap(k)}</option>)}</select></div>
          <div><label htmlFor="th-font">Font</label>
            <select id="th-font" name="font" defaultValue={current.font}>{Object.keys(FONTS).map((k) => <option key={k}>{k}</option>)}</select></div>
        </div>
        <div><label htmlFor="th-radius">Corners</label>
          <select id="th-radius" name="radius" defaultValue={current.radius}>{Object.keys(RADII).map((k) => <option key={k}>{k}</option>)}</select></div>
        <div><label>Light or dark</label>
          <div className="radio-seg" role="radiogroup" aria-label="Light or dark">
            {(Object.keys(MODES) as Theme["mode"][]).map((k) => <label key={k}><input type="radio" name="mode" value={k} defaultChecked={current.mode === k} /><span>{MODES[k]}</span></label>)}
          </div>
          <p className="note">Each phone can still switch with the sun/moon button; this is what everyone sees first.</p></div>
      </section>

      <section className="card stack" aria-label="Preview">
        <h2 style={{ fontSize: 19 }}>Preview</h2>
        <div className="hero" style={{ paddingBottom: 16 }}><div className="day" style={{ fontSize: 44 }}>Day 31</div><div className="stage">Excavation, basement & plinth</div>
          <div className="legend"><span><i style={{ background: "var(--on-blue)" }} />Built</span><span><i style={{ background: "var(--hivis)" }} />Now</span></div></div>
        <div className="row" style={{ padding: 0 }}><span className="ico" aria-hidden="true">₹</span><div className="main"><div className="t">Laxmi Steels</div><div className="m">Bill LS-221, 7 Dec</div></div><span className="chip c-blue">To pay</span></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span className="btn go">Add</span><span className="btn blue">Save</span><span className="btn">Cancel</span><span className="more-link" style={{ alignSelf: "center" }}>A link</span>
        </div>
        <input placeholder="A text field / ఒక ఫీల్డ్" aria-label="Sample text field" />
      </section>

      <div style={{ display: "flex", gap: 8 }}>
        <Submit className="btn blue wide">Save theme</Submit>
        {!isDefault && <Submit className="btn" name="reset" value="1" pending="Resetting…">Reset to default</Submit>}
      </div>
    </form>
  );
}
