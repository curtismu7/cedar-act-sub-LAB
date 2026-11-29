import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import TopMenu from "./top-menu/TopMenu.jsx";
import StoryToggle, { storyKey } from "./story/StoryToggle.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import ShelfLink from "./components/ShelfLink.jsx";
import HelpDialog from "./help-dialog/HelpDialog.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import { HELP_SECTIONS } from "./helpContent.js";
import { TALK_TRACK } from "./talkTrack.js";
import "./top-menu/top-menu.css";
import ModeModal from "./mode-modal/ModeModal.jsx";
import FlowSim from "./FlowSim.jsx";
import ScenarioPicker from "./ScenarioPicker.jsx";
import Evidence from "./Evidence.jsx";
import RealRunPanel from "./RealRunPanel.jsx";
import { useApi, postJson } from "./api.js";

// The version the header shows: package.json's, fixed at build time (vite.config.js).
const LAB_VERSION = typeof __LAB_VERSION__ === "string" ? __LAB_VERSION__ : null;

// Story mode (shared/story/README.md): the toggle is in the shell's extra slot; the walk-through itself is lazy-loaded, so Demo mode never pays for it.
const STORY_PREFIX = "cas";
const StoryRoot = lazy(() => import("./StoryRoot.jsx"));
// The Real-or-mock modal (shared/mode-modal): the one-line facts the old simulation banner carried. The measured card is static evidence in both modes.
const MODE_LINES = {
  mock: "Everything on this page is simulated: a mock token and a mock door that checks one rule shape, not a Cedar engine, and it decides nothing real (whether the real rule compares exactly was not measured). Only the measured card further down is static evidence from a real tenant.",
  real: "REAL is one read-only probe: a token from your PingFederate, then tools/list, CountTool and ListIndexTool on your door, with the real token shown on purpose; it creates no policy, so it shows only what your door already has. The scenarios, the flow and the mock door (one rule shape, not a Cedar engine) stay simulated, and the measured card is static evidence.",
};

// If the Story chunk cannot load (the lab was rebuilt, a stale file name, the network) the page must survive: Demo mode is never taken down by Story.
class StoryBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="story-bar" role="alert" data-testid="story-error">
        <span className="story-msg">Story could not load. Reload the page and try again.</span>
        <button type="button" onClick={this.props.onExit}>Exit</button>
      </div>
    );
  }
}

// Presenter mode (rule 3): shows the talk-track line for the current scenario while presenting.
function presenterSay(active) {
  return active ? active.say : "Pick a step and press Simulate. Start with step 1: no policy, both tools allowed.";
}

export default function App() {
  const [reloadKey, setReloadKey] = useState(0);
  const catalog = useApi("/api/catalog", [reloadKey]);
  const info = useApi("/api/info", [reloadKey]);
  const [source, setSource] = useState("mock");
  const [modeKnown, setModeKnown] = useState(false); // true once /api/info has said which mode the server holds; the modal shows nothing before (and when it fails)
  const [activeScenario, setActiveScenario] = useState(null);
  const [resetKey, setResetKey] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("theme") || "auto"; } catch { return "auto"; }
  });
  const [presenter, setPresenter] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  // Story mode: on = Demo|Story toggle; toggleKey remounts the toggle so its state matches the view after an Exit.
  const [storyOn, setStoryOn] = useState(() => { try { return localStorage.getItem(storyKey(STORY_PREFIX)) === "story" || new URLSearchParams(window.location.search).has("story"); } catch { return false; } });
  const [toggleKey, setToggleKey] = useState(0);
  // The section the nav marks as current: follows the link the viewer picked, and the address when it changes.
  const [section, setSection] = useState(() => (typeof location !== "undefined" && location.hash === "#evidence" ? "evidence" : "flow"));
  const modeBox = useRef(null);

  useEffect(() => {
    if (theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("theme", theme); } catch { /* none */ }
  }, [theme]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && presenter) setPresenter(false);
      if (e.key.toLowerCase() === "p" && e.altKey) setPresenter((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenter]);

  useEffect(() => {
    const onHash = () => setSection(location.hash === "#evidence" ? "evidence" : location.hash === "#flow" ? "flow" : (s) => s);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (info.data) { setSource(info.data.source); setModeKnown(true); }
  }, [info.data]);

  const realOff = info.data ? info.data.realAvailable === false : false;
  // The shared TopMenu (byte-pinned) draws the Mode select without a way to describe it, so the visible reason is linked to it here.
  useEffect(() => {
    const select = modeBox.current && modeBox.current.querySelector('[data-testid="mode-select"]');
    if (!select) return undefined;
    if (realOff) select.setAttribute("aria-describedby", "real-reason");
    else select.removeAttribute("aria-describedby");
    return () => select.removeAttribute("aria-describedby");
  }, [realOff]);

  // Rule 19: the toggle posts the mode, then reloads all data. Real answers 409 here (owner-only, see the reason in the toggle).
  const switchMode = async (target) => {
    const r = await postJson("/api/mode", { source: target });
    if (r.status === 200) {
      setSource(r.body.source);
      setReloadKey((k) => k + 1);
    }
  };

  const reset = async () => {
    await postJson("/api/reset", {});
    setActiveScenario(null);
    setResetKey((k) => k + 1);
  };

  const onView = (on) => {
    setStoryOn(on);
    try { localStorage.setItem(storyKey(STORY_PREFIX), on ? "story" : "demo"); } catch { /* storage blocked: the choice just does not persist */ }
  };
  // Exit in the Story bar: back to Demo, remembered, and ?story=1 dropped from the address so a reload stays in Demo.
  const leaveStory = () => {
    try { const u = new URL(window.location.href); if (u.searchParams.has("story")) { u.searchParams.delete("story"); window.history.replaceState(null, "", u); } } catch { /* no address to tidy */ }
    setToggleKey((k) => k + 1);
    onView(false);
  };

  const data = catalog.data;
  return (
    <div className="app">
      <header className="shell-bar">
        <div className="shell-brand">
          <span className="brand-mark" aria-hidden="true">◆</span>
          Cedar act.sub Lab
        </div>
        <nav className="shell-nav" aria-label="Sections">
          <a href="#flow" aria-current={section === "flow" ? "page" : undefined} onClick={() => setSection("flow")}>Walk</a>
          <a href="#evidence" aria-current={section === "evidence" ? "page" : undefined} onClick={() => setSection("evidence")}>Measured</a>
        </nav>
        <div className="shell-right" ref={modeBox}>
          <TopMenu
            mode={{ value: source === "real" ? "real" : "mock", onChange: (m) => switchMode(m === "real" ? "real" : "mock"), realAvailable: info.data ? info.data.realAvailable !== false : null, realHint: info.data?.realReason || undefined }}
            theme={{ value: theme, onChange: setTheme }}
            present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (Alt+P)" }}
            talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
            help={{ onClick: () => setHelpOpen(true), title: "What this lab is, and what is simulated" }}
            version={LAB_VERSION}
            onReset={reset}
            extra={<>
              <label className="speed-control" htmlFor="speed">Speed
                <select id="speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                  <option value={0.5}>0.5×</option>
                  <option value={1}>1×</option>
                  <option value={2}>2×</option>
                  <option value={4}>4×</option>
                </select>
              </label>
              <StoryToggle key={toggleKey} prefix={STORY_PREFIX} onChange={onView} />
              {realOff ? (
                <span id="real-reason" className="real-reason" data-testid="real-reason">
                  Real is owner-only: run <code>npm run real</code> in a terminal (see Run it yourself, below).
                </span>
              ) : source === "real" ? (
                <span id="real-reason" className="real-reason" data-testid="real-on-hint">
                  REAL mode: the Real run panel below talks to your PingFederate and door. Everything else stays simulated.
                </span>
              ) : null}
            </>}
          >
            <ShelfLink />
            <VerifyMark id="cedar-act-sub-lab" />
          </TopMenu>
        </div>
      </header>
      <div className="accent-rule" aria-hidden="true" />
      <main>
        {(catalog.error || info.error) && (
          <div className="error-pane" role="alert" data-testid="load-error">
            <span>The page could not load its data: {catalog.error || info.error}.</span>
            <button type="button" onClick={() => setReloadKey((k) => k + 1)}>Retry</button>
          </div>
        )}
        <section className="card intro" data-testid="intro">
          <h1>Does Privilege's Cedar match the agent's act.sub claim?</h1>
          <p>Cedar is the policy language Privilege uses for its AI policies; this lab shows one rule shape in it. A measured run, simulated here. One agent token, two tools, one act.sub policy on each: the tool whose policy names this agent is allowed, the tool whose policy names a different agent is refused.</p>
          {data && <p className="hint">{data.mockNote}</p>}
        </section>
        {presenter && (
          <aside className="presenter-say" data-testid="presenter-say" aria-label="Talk track">
            {presenterSay(activeScenario)}
          </aside>
        )}
        <ScenarioPicker scenarios={(data && data.scenarios) || []} active={activeScenario} onSelect={setActiveScenario} />
        {source === "real" && <RealRunPanel />}
        <FlowSim activeScenario={activeScenario} speed={speed} resetKey={resetKey} />
        <Evidence evidence={data && data.evidence} />
      </main>
      <ModeModal mode={modeKnown ? source : null} lines={MODE_LINES} suppress={storyOn} storageKey="cas-mode" />
      <HelpDialog isOpen={helpOpen} onClose={() => setHelpOpen(false)} sections={HELP_SECTIONS} />
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={TALK_TRACK} />

      {storyOn ? (
        <StoryBoundary onExit={leaveStory}>
          <Suspense fallback={null}>
            <StoryRoot mode="mock" ready={Boolean(info.data)} onExit={leaveStory} prefix={STORY_PREFIX} />
          </Suspense>
        </StoryBoundary>
      ) : null}
      <footer className="app-footer">
        Tester tier · runs are simulated · mock tokens labelled · the measured card is static evidence from 2026-11-16
      </footer>
    </div>
  );
}
