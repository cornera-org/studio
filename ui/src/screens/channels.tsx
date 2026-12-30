import { useCallback, useEffect, useMemo, useState } from "react";
import { go, hasOverlay, typing } from "../commands.ts";
import { number } from "../i18n/format.ts";
import { channelName } from "../i18n/index.ts";
import { configureTile, currentSheet } from "../layout/edit.ts";
import { tiles } from "../layout/tree.ts";
import { Field, NumberInput, TextInput } from "../parts/fields.tsx";
import { Icon } from "../parts/icons.tsx";
import { colours, FONT, lapColour } from "../plot/colours.ts";
import { trace } from "../plot/draw.ts";
import { niceRange } from "../plot/scale.ts";
import { type Paint, Surface } from "../plot/surface.tsx";
import type { ChannelInfo } from "../service/types.ts";
import { languageOf, saveStyle, useStudio, useText } from "../state/studio.ts";
import { useAxis, useLaps, useLines, useLook } from "../tiles/hooks.ts";
import { otherPanes, type TracesSettings } from "../tiles/traces.tsx";

function ChannelPreview({ channel, unit }: { channel: string; unit: string }) {
  const laps = useLaps();
  const axis = useAxis();
  const [lines] = useLines(laps, axis, [channel]);
  const paint = useCallback<Paint>(
    (context, width, height) => {
      const theme = colours.get();
      const there = (lines ?? []).flatMap((it) => it ?? []);
      if (there.length === 0) return;
      const [low, high] = niceRange(
        Math.min(...there.map((it) => it.min)),
        Math.max(...there.map((it) => it.max)),
      );
      const to = Math.max(...there.map((it) => it.length));
      const area = { x: 0, y: 10, width, height: height - 20, from: 0, to, low, high };
      if (low < 0 && high > 0) {
        context.fillStyle = theme.line;
        context.fillRect(0, area.y + (high / (high - low)) * area.height, width, 1);
      }
      lines?.forEach((line, index) => {
        if (!line) return;
        context.beginPath();
        trace(context, line, area);
        context.strokeStyle = theme[lapColour(laps[index]?.colour ?? 0)];
        context.lineWidth = 1.6;
        context.stroke();
      });
      context.font = FONT;
      context.fillStyle = theme.muted;
      context.textBaseline = "top";
      context.fillText(`${number(high, 1)} ${unit}`, 10, 10);
      context.textBaseline = "bottom";
      context.fillText(`${number(low, 1)} ${unit}`, 10, height - 10);
    },
    [lines, laps, unit],
  );
  return <Surface paint={paint} />;
}

function Editor({ channel }: { channel: ChannelInfo }) {
  const words = useText();
  const language = useStudio(languageOf);
  const style = useStudio((state) => state.catalog.channels[channel.id]);
  const look = useLook(channel.id);
  const hasTraces = useStudio(() =>
    tiles(currentSheet()?.layout ?? null).some((it) => it.type === "traces"),
  );
  const change = (part: Partial<NonNullable<typeof style>>) =>
    void saveStyle(channel.id, { name: {}, hold: channel.step, ...style, ...part });

  const addToSheet = () => {
    const all = tiles(currentSheet()?.layout ?? null);
    const target = all.find((it) => it.type === "traces");
    if (!target) return;
    const settings = target.settings as unknown as TracesSettings;
    const panes = [...settings.panes, ...otherPanes(useStudio.getState(), settings)];
    configureTile(target.id, { panes: [...panes, { channels: [channel.id], height: 1 }] });
    go("laps");
  };

  return (
    <section className="panel">
      <div className="surface-card wide" style={{ gap: 12 }}>
        <div className="row">
          <div className="grow" style={{ minWidth: 0 }}>
            <h2>{look.name}</h2>
            <span className="figure quiet">
              {channel.id} · {number(channel.rate, channel.rate < 10 ? 1 : 0)} Hz
            </span>
          </div>
          <button type="button" className="button main" disabled={!hasTraces} onClick={addToSheet}>
            <Icon name="plus" size={14} />
            {words.channels.addToSheet}
          </button>
        </div>
        <div className="plotbox" style={{ minHeight: 190, flex: "none" }}>
          <ChannelPreview channel={channel.id} unit={channel.unit} />
        </div>
      </div>

      <div className="surface-card" style={{ maxWidth: 460, gap: 12 }}>
        <div style={{ display: "grid", gap: 6 }}>
          <Field label={words.common.name}>
            <TextInput
              value={look.name}
              onCommit={(name) => change({ name: { ...style?.name, [language]: name } })}
            />
          </Field>
          <Field label={words.common.unit} inline>
            <select
              className="input"
              value={channel.unit}
              disabled={channel.units.length < 2}
              onChange={(event) => change({ unit: event.target.value })}
            >
              {channel.units.map((it) => (
                <option key={it} value={it}>
                  {it || "–"}
                </option>
              ))}
            </select>
          </Field>
          <Field label={words.channels.decimals} inline>
            <NumberInput
              value={style?.decimals}
              placeholder={words.tile.auto}
              onCommit={(it) =>
                change({
                  decimals: it === undefined ? undefined : Math.max(0, Math.min(6, Math.round(it))),
                })
              }
            />
          </Field>
          <Field label={words.channels.min} inline>
            <NumberInput
              value={style?.min}
              placeholder={words.tile.auto}
              onCommit={(min) => change({ min })}
            />
          </Field>
          <Field label={words.channels.max} inline>
            <NumberInput
              value={style?.max}
              placeholder={words.tile.auto}
              onCommit={(max) => change({ max })}
            />
          </Field>
        </div>
        <p className="quiet">
          {words.channels.range}:{" "}
          <b className="figure">
            {number(channel.min, look.decimals)} … {number(channel.max, look.decimals)}{" "}
            {channel.unit}
          </b>
        </p>
      </div>
    </section>
  );
}

export function ChannelsScreen() {
  const words = useText();
  const channels = useStudio((state) =>
    state.session ? state.details[state.session]?.channels : undefined,
  );
  const catalog = useStudio((state) => state.catalog);
  const language = useStudio(languageOf);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const named = useMemo(() => {
    const all = (channels ?? []).map((it) => ({
      ...it,
      text: channelName(catalog, it.id, language, it.name),
    }));
    return all.sort((a, b) => a.text.localeCompare(b.text));
  }, [channels, catalog, language]);
  const found = useMemo(
    () => named.filter((it) => `${it.text} ${it.id}`.toLowerCase().includes(query.toLowerCase())),
    [named, query],
  );
  const selected = channels?.find((it) => it.id === (chosen ?? found[0]?.id));
  useEffect(() => {
    const onChannelKey = (event: KeyboardEvent) => {
      if (hasOverlay() || typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (found.length === 0) return;
      event.preventDefault();
      const at = selected ? found.findIndex((it) => it.id === selected.id) : -1;
      const next =
        event.key === "ArrowDown"
          ? found[Math.min(found.length - 1, at + 1)]
          : found[Math.max(0, at - 1)];
      if (next) setChosen(next.id);
    };
    window.addEventListener("keydown", onChannelKey);
    return () => window.removeEventListener("keydown", onChannelKey);
  }, [found, selected]);
  if (!channels) {
    return (
      <div className="empty">
        <span>{words.laps.choose}</span>
        <button type="button" className="button main" onClick={() => go("library")}>
          {words.screens.library}
        </button>
      </div>
    );
  }
  return (
    <div className="pair">
      <aside className="panel">
        <div className="search-box">
          <input
            className="input"
            type="search"
            data-search="true"
            placeholder={words.common.search}
            aria-label={words.common.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                if (query) setQuery("");
                else event.currentTarget.blur();
              }
            }}
          />
          {!query && <kbd className="search-kbd">/</kbd>}
        </div>
        <div className="list">
          {found.map((it) => (
            <button
              key={it.id}
              type="button"
              aria-current={it.id === selected?.id}
              onClick={() => setChosen(it.id)}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {it.text}
              </span>
              <small>
                {[it.unit, `${number(it.rate, it.rate < 10 ? 1 : 0)} Hz`]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </button>
          ))}
        </div>
      </aside>
      {selected && <Editor key={selected.id} channel={selected} />}
    </div>
  );
}
