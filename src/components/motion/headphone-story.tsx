"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUpRight } from "lucide-react";
import { formatMoney } from "@/lib/money";
import type { HeadphoneSpecifications, ProductAsset } from "@/types/product";
import "./headphone-story.css";

type Scene = "form" | "detail" | "control";
type Story = {
  name: string;
  href: string;
  poster: ProductAsset;
  photoCount: number;
  priceMinor: number;
  orders: boolean;
  specs: HeadphoneSpecifications;
};

type Point = [number, number];
const STORY_TRAVEL_KEY = "shopthie:headphone-story-active";

// Model space: the headband spans X, cup openings face inward along X.
// All surfaces, including the far side of each cushion, share the same camera.
function drawHeadphones(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number,
  tilt: Point,
) {
  ctx.clearRect(0, 0, width, height);
  const yaw = 0.64 + Math.sin(progress * Math.PI * 1.5) * 0.7 - progress * 0.66 + tilt[0];
  const pitch = 0.16 - 0.36 * progress + tilt[1];
  const roll = -0.12 + 0.24 * progress;
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const size = Math.min(width, height) * 0.328;
  const project = (x: number, y: number, z: number): Point => {
    const depth = x * sy + z * cy;
    const scale = (size * 7) / (7 - depth * cp - y * sp);
    return [(x * cy - z * sy) * scale, (y * cp - depth * sp) * scale];
  };
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(roll);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  function path(points: Point[]) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  }
  function line(points: Point[], color: string, thickness: number) {
    path(points);
    ctx.strokeStyle = color;
    ctx.lineWidth = size * thickness;
    ctx.stroke();
  }
  const arc = (radius: number, z: number) =>
    Array.from({ length: 49 }, (_, i) => {
      const a = (Math.PI * i) / 48;
      return project(radius * Math.cos(a), -0.12 - radius * Math.sin(a) * 1.04, z);
    });
  const band = () => {
    const front = arc(1, 0.19),
      back = arc(1, -0.19);
    const weave = ctx.createLinearGradient(-size, 0, size, 0);
    weave.addColorStop(0, "#4b5950");
    weave.addColorStop(0.45, "#adbb9e");
    weave.addColorStop(1, "#414c40");
    path([...front, ...back.toReversed()]);
    ctx.fillStyle = weave;
    ctx.fill();
    for (let i = 1; i < 18; i++) line(arc(1, -0.19 + i * 0.021), "#17251c77", 0.005);
    for (const z of [-0.19, 0.19]) {
      line(arc(1, z), "#384439", 0.084);
      line(arc(1.012, z), "#84947e", 0.055);
      line(arc(1.028, z), "#e0ead7", 0.009);
    }
  };
  function cup(side: number) {
    // Sweep elliptical sections along the cup axis, back to front. Each
    // section has a different projected centre and perspective radius.
    const outside = side * sy > 0.13;
    const point = (x: number, y: number, z: number) => project(side * (x - 0.13 * y), 0.56 + y, z);
    const ring = (x: number, r: number) =>
      Array.from({ length: 64 }, (_, i) => {
        const a = (i * Math.PI) / 32;
        return point(x, 0.66 * r * Math.sin(a), 0.52 * r * Math.cos(a));
      });
    const finish = (...colors: string[]) => {
      const gradient = ctx.createLinearGradient(
        ...point(0.92, -0.64, -0.24),
        ...point(0.92, 0.66, 0.21),
      );
      colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
      return gradient;
    };
    const leather = finish("#899184", "#384139", "#171e19", "#353d34", "#0d100f");
    const rim = finish("#f9fff4", "#687467", "#dbe1cc", "#677368", "#303a34");
    const shell = finish("#f3f7e9", "#a4b1a0", "#c8d3bf", "#8d9e90", "#526356");
    const sections: [number, number, string | CanvasGradient][] = [
      [0.47, 0.48, "#101411"],
      [0.46, 0.59, "#303931"],
      [0.44, 0.72, leather],
      [0.49, 0.87, leather],
      [0.55, 0.94, leather],
      [0.66, 0.95, leather],
      [0.71, 0.92, "#0c120f"],
      [0.73, 0.94, rim],
      [0.76, 0.99, "#364138"],
      [0.8, 1, rim],
      [0.96, 1, rim],
      [1.03, 0.97, rim],
      [1.09, 0.89, shell],
      [1.12, 0.78, shell],
    ];
    if (!outside) sections.reverse();
    let previous: Point[] | undefined;
    for (const [x, r, material] of sections) {
      const face = ring(x, r);
      ctx.fillStyle = material;
      if (previous) {
        // Join matching vertices into solid walls. Wind the quads alike so
        // overlapping projections fill rather than cancel at the silhouette.
        ctx.beginPath();
        for (let i = 0; i < face.length; i++) {
          const j = (i + 1) % face.length;
          const [a, b, c, d] = [previous[i], previous[j], face[j], face[i]];
          const forward = (b[0] - a[0]) * (d[1] - a[1]) > (b[1] - a[1]) * (d[0] - a[0]);
          ctx.moveTo(...a);
          ctx.lineTo(...(forward ? b : d));
          ctx.lineTo(...c);
          ctx.lineTo(...(forward ? d : b));
          ctx.closePath();
        }
        ctx.fill();
      }
      path(face);
      ctx.fill();
      previous = face;
    }
    if (outside) {
      line(ring(1.1, 0.86).slice(34, 56), "#f8fff595", 0.009);
      line([point(1.12, 0.41, -0.065), point(1.12, 0.41, 0.065)], "#28312a", 0.022);
      for (let i = -2; i <= 2; i++)
        line([point(1.12, -0.42, i * 0.027), point(1.12, -0.405, i * 0.027)], "#536156", 0.012);
    } else {
      for (let i = -6; i <= 6; i++) {
        const y = i * 0.044,
          z = Math.sqrt(1 - (y / 0.3) ** 2) * 0.2;
        line([point(0.47, y, -z), point(0.47, y, z)], "#424e43", 0.008);
      }
    }
    const joint = point(0.9, -0.63, 0);
    for (const z of [-0.19, 0.19])
      line([project(side, -0.12, z), project(side, -0.23, 0)], "#62725e", 0.078);
    const stem = [project(side, -0.22, 0), joint];
    line(stem, "#333b33", 0.09);
    line(stem, "#c0cabe", 0.067);
    line(stem, "#f7fcef", 0.022);
    if (side === 1) {
      line([point(0.91, -0.61, -0.2), point(0.91, -0.665, -0.2)], "#526056", 0.09);
      line([point(0.91, -0.651, -0.2), point(0.91, -0.67, -0.2)], "#e0e8dc", 0.082);
    }
  }
  const near = sy >= 0 ? 1 : -1;
  cup(-near);
  band();
  cup(near);
  ctx.restore();
}

function observeModel(
  stage: HTMLDivElement,
  canvas: HTMLCanvasElement,
  show: (scene: Scene | null) => void,
) {
  const track = stage.parentElement!;
  const motion = matchMedia("(prefers-reduced-motion: reduce), (max-height: 549px)");
  const connection = (
    navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }
  ).connection;
  let frame = 0;
  let restoreFrame = 0;
  let intersecting = false;
  let failed = false;
  let lastScene: Scene | null = null;
  const tilt: Point = [0, 0];
  const target: Point = [0, 0];
  const eligible = () => !failed && !motion.matches && !connection?.saveData;
  const visible = () => intersecting && document.visibilityState === "visible";
  const travelSize = () => {
    const value = Number.parseFloat(getComputedStyle(track).getPropertyValue("--headphone-travel"));
    return Number.isFinite(value) ? value : 1160;
  };
  const compensateCollapsedTravel = () => {
    const bottom = track.getBoundingClientRect().bottom + window.scrollY;
    if (window.scrollY <= bottom + 1) return false;
    window.scrollBy(0, -travelSize());
    return true;
  };
  const suspend = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const fallback = () => {
    failed = true;
    update();
  };
  function draw() {
    frame = 0;
    if (!eligible() || !visible()) return;
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (!width || !height) return;
    // CSS owns the sticky travel. Read its actual displacement; never drive
    // scroll, pin via JS, or create another smoothing/ticker lifecycle.
    const travel = track.offsetHeight - stage.offsetHeight;
    const progress = travel > 0 ? Math.min(1, Math.max(0, stage.offsetTop / travel)) : 0;
    const scene = progress < 0.25 ? "form" : progress < 0.67 ? "detail" : "control";
    const ratio = Math.min(devicePixelRatio, 1.75);
    const started = performance.now();
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx || ctx.isContextLost?.()) return fallback();
      if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
      if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      tilt[0] += (target[0] - tilt[0]) * 0.2;
      tilt[1] += (target[1] - tilt[1]) * 0.2;
      drawHeadphones(ctx, width, height, progress, tilt);
    } catch {
      return fallback();
    }
    stage.dataset.renderCount = String(Number(stage.dataset.renderCount ?? 0) + 1);
    stage.dataset.renderMs = (performance.now() - started).toFixed(2);
    if (lastScene !== scene) {
      lastScene = scene;
      try {
        sessionStorage.setItem(STORY_TRAVEL_KEY, `active:${Math.round(window.scrollY)}`);
      } catch {
        // Storage can be unavailable in privacy-restricted browsing contexts.
      }
      show(scene);
    }
    if (Math.abs(tilt[0] - target[0]) + Math.abs(tilt[1] - target[1]) > 0.001) requestDraw();
  }
  function requestDraw() {
    if (!frame && eligible() && visible()) frame = requestAnimationFrame(draw);
  }
  function update() {
    suspend();
    if (!eligible()) {
      lastScene = null;
      show(null);
    } else requestDraw();
  }
  function move(event: PointerEvent) {
    if (event.pointerType === "touch" || !eligible() || !visible()) return;
    const bounds = canvas.getBoundingClientRect();
    target[0] = ((event.clientX - bounds.left) / bounds.width - 0.5) * 0.64;
    target[1] = ((event.clientY - bounds.top) / bounds.height - 0.5) * -0.4;
    requestDraw();
  }
  function reset() {
    target.fill(0);
    requestDraw();
  }
  const observer = new IntersectionObserver(([entry]) => {
    intersecting = entry.isIntersecting;
    update();
  });
  const resize = new ResizeObserver(requestDraw);
  const rememberScroll = () => {
    if (lastScene !== null) {
      try {
        sessionStorage.setItem(STORY_TRAVEL_KEY, `active:${Math.round(window.scrollY)}`);
      } catch {
        // Storage can be unavailable in privacy-restricted browsing contexts.
      }
    }
    requestDraw();
  };
  observer.observe(stage);
  resize.observe(canvas);
  let hadActiveStory = false;
  let restoredScroll: number | null = null;
  try {
    const navigation = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    const stored = sessionStorage.getItem(STORY_TRAVEL_KEY)?.split(":");
    hadActiveStory =
      stored?.[0] === "active" &&
      (navigation?.type === "reload" || navigation?.type === "back_forward");
    const value = Number(stored?.[1]);
    if (Number.isFinite(value)) restoredScroll = value;
  } catch {
    // Storage can be unavailable in privacy-restricted browsing contexts.
  }
  let restoreOnScroll: (() => void) | undefined;
  let restoreObserver: MutationObserver | undefined;
  if (hadActiveStory) {
    let restored = false;
    const finishRestore = () => {
      try {
        sessionStorage.removeItem(STORY_TRAVEL_KEY);
      } catch {
        // Storage can be unavailable in privacy-restricted browsing contexts.
      }
      if (restoreOnScroll) window.removeEventListener("scroll", restoreOnScroll);
      restoreObserver?.disconnect();
    };
    restoreOnScroll = () => {
      if (restored || !eligible() || lastScene !== null) return;
      const target = restoredScroll === null ? null : Math.max(0, restoredScroll - travelSize());
      if (target !== null) window.scrollTo(0, target);
      if (
        (target !== null && Math.abs(window.scrollY - target) < 2) ||
        compensateCollapsedTravel()
      ) {
        restored = true;
        finishRestore();
      }
    };
    restoreObserver = new MutationObserver(restoreOnScroll);
    restoreObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-intro-state"],
    });
    window.addEventListener("scroll", restoreOnScroll, { passive: true });
    restoreFrame = window.setTimeout(() => {
      restoreOnScroll?.();
      if (!restored) finishRestore();
    }, 1000);
  }
  motion.addEventListener("change", update);
  connection?.addEventListener?.("change", update);
  document.addEventListener("visibilitychange", update);
  window.addEventListener("scroll", rememberScroll, { passive: true });
  canvas.addEventListener("contextlost", fallback);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerleave", reset);
  return () => {
    failed = true;
    suspend();
    window.clearTimeout(restoreFrame);
    if (restoreOnScroll) window.removeEventListener("scroll", restoreOnScroll);
    restoreObserver?.disconnect();
    observer.disconnect();
    resize.disconnect();
    motion.removeEventListener("change", update);
    connection?.removeEventListener?.("change", update);
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("scroll", rememberScroll);
    canvas.removeEventListener("contextlost", fallback);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerleave", reset);
  };
}

export function HeadphoneStory({
  name,
  href,
  poster,
  photoCount,
  priceMinor,
  specs,
  orders,
}: Story) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const previousScene = useRef<Scene | null>(null);
  const [scene, show] = useState<Scene | null>(null);
  useEffect(() => {
    if (!stage.current || !canvas.current || !window.IntersectionObserver || !window.ResizeObserver)
      return;
    return observeModel(stage.current, canvas.current, show);
  }, []);
  useLayoutEffect(() => {
    const wasActive = previousScene.current !== null;
    previousScene.current = scene;
    if (!wasActive || scene !== null || !stage.current) return;
    const timer = window.setTimeout(() => {
      const track = stage.current?.parentElement;
      if (!track) return;
      const travel = Number.parseFloat(
        getComputedStyle(track).getPropertyValue("--headphone-travel"),
      );
      const bottom = track.getBoundingClientRect().bottom + window.scrollY;
      if (window.scrollY > bottom + 1)
        window.scrollTo({
          top: window.scrollY - (Number.isFinite(travel) ? travel : 1160),
          left: 0,
          behavior: "auto",
        });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [scene]);
  const chapters = {
    form: ["Over the ear.", "A sculpted silhouette for your listening corner."],
    detail: ["Inside the cups.", specs.chip ?? "A closer look at the curve of each ear cup."],
    control: ["Tune in.", specs.noise_control ?? "Pick a favourite record and settle in."],
  };
  const [title, copy] = chapters[scene ?? "form"];
  return (
    <div className="headphone-track">
      <div
        ref={stage}
        className="headphone-story hero-visual"
        data-headphone-story
        data-model-state={scene ? "active" : "fallback"}
        data-scene={scene ?? "form"}
      >
        <div className="headphone-stage">
          <div className="hero-product">
            <Image
              data-poster
              src={poster.src}
              alt={poster.alt}
              fill
              sizes="(max-width: 760px) 90vw, 48vw"
              preload
            />
          </div>
          <canvas ref={canvas} data-renderer="procedural-headphones" aria-hidden="true" />
        </div>
        <div className="headphone-caption">
          <Link className="headphone-story-action" href={href}>
            {name}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
          <div className="headphone-story-copy" data-scene-copy>
            <div>
              <h2>{title}</h2>
              <p>{copy}</p>
              {!scene && <p>{[specs.chip, specs.noise_control].filter(Boolean).join(" · ")}</p>}
            </div>
            <div data-scene-stat key={scene}>
              <strong>{scene === "detail" ? photoCount : formatMoney(priceMinor)}</strong>
              {scene === "detail" ? "Product photos" : orders ? "USD" : "Demo price"}
            </div>
          </div>
          <div className="headphone-story-meta">
            <a href={poster.creditId ? `#credit-${poster.creditId}` : "#credits"}>Photo credits</a>
            <a href="#introduction">
              Continue <ArrowDown size={14} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
