// AgentSprite â€” animated office-employee character
// Extends PIXI.Container; orchestrates body, nameLabel, statusIndicator, speechBubble

import {
  AnimatedSprite,
  Container,
  Graphics,
  Text,
  TextStyle,
  Texture,
  Ticker,
  type Spritesheet,
} from "pixi.js";
import type { AgentState, Status, Tier } from "../types/agent";
import type { GridPosition } from "../types/office";
import { isoToScreen } from "./utils/isometric";
import { AnimationController, walkAnimationForDirection } from "./AnimationController";
import { SpeechBubble } from "./SpeechBubble";
import { advanceWalk, type WalkPoint } from "./walkMotion";
import { tintForAccent } from "../../../workstations";

/** Walking speed in pixels per second */
const WALK_SPEED_PX = 205;

/** All agents render with the same visual tier (green hoodie) regardless of actual tier */
const VISUAL_TIER: Tier = "middle";

/** Thinking dot fill colour per tier â€” must match tierColor() in ui/utils.ts */
const TIER_DOT_COLOR: Record<Tier, number> = {
  expert: 0xffd700, // gold
  senior: 0x4a9eff,   // blue
  middle: 0x22c55e,   // green
  junior: 0x9ca3af,   // grey
};

/** Thinking dot stroke (darker variant) per tier */
const TIER_DOT_STROKE: Record<Tier, number> = {
  expert: 0xb89b00,
  senior: 0x2d6fbf,
  middle: 0x1a9a48,
  junior: 0x6b7280,
};

/** Name label text style */
const NAME_STYLE = new TextStyle({
  fontFamily: "Arial, sans-serif",
  fontSize: 23,
  fill: 0xffffff,
  stroke: { color: 0x243e70, width: 4 },
  align: "center",
});

/** Status indicator icon colours */
const INDICATOR_COLORS = {
  tool: 0x9b59b6,
  complete: 0x2ecc71,
  error: 0xe74c3c,
} as const;

const FRAME_SIZE = 96;
const CHIBI_SCALE = 0.85;
const ACTIVITY_LABELS: Partial<Record<Status, string>> = {
  idle: "Sẵn sàng", walking_to_desk: "Đang đi", tool_use: "Đang làm", thinking: "Review",
};
const ACTIVITY_INK: Partial<Record<Status, number>> = {
  walking_to_desk: 0x2957a5, tool_use: 0x21664f, thinking: 0x724499,
};
type Leisure = "coffee" | "sitting" | "gaming" | "chatting" | "phone";
const LEISURE_LABEL: Record<Leisure, string> = {
  coffee: "Uống cà phê", sitting: "Nghỉ sofa", gaming: "Chơi game", chatting: "Trò chuyện", phone: "Xem điện thoại",
};

/**
 * Visual representation of a single AI agent in the isometric office.
 * All visual sub-components are children of this Container.
 */
export class AgentSprite extends Container {
  readonly agentId: string;

  private body: AnimatedSprite;
  private disconnectedTint?: number;
  private readonly leisureProp = new Graphics();
  private leisure?: Leisure;
  private leisureTime = 0;
  private reduced = false;

  /** Reference to the agent's spritesheet â€” used to switch animations */
  private readonly spritesheet: Spritesheet | null;

  private tier: Tier;
  private readonly nameLabel: Text;
  private readonly roomDot?: Graphics;
  private readonly activityLabel: Text;
  private readonly labels = new Container();
  private stationLabel?: { position: GridPosition; x: number; y: number };
  private readonly statusIndicator: Container;
  private readonly selectionHighlight: Graphics;
  private readonly speechBubble: SpeechBubble;

  private readonly animController: AnimationController;

  // Walking state
  private walkPath: GridPosition[] = [];
  private walkPoints: WalkPoint[] = [];
  private walkFacing: 1 | -1 = 1;
  private walkOnArrive: (() => void) | null = null;
  private currentGridPos: GridPosition = { col: 0, row: 0 };
  private pixelOffset = { x: 0, y: 0 };

  // Thinking bounce animation
  private _thinkingBounce: ((ticker: Ticker) => void) | null = null;

  constructor(agent: AgentState, spritesheet: Spritesheet | null, accent: number | null = null) {
    super();

    this.agentId = agent.id;
    this.spritesheet = spritesheet;
    this.tier = agent.tier;
    this.currentGridPos = { col: 0, row: 0 };

    // Selection highlight (rendered beneath everything)
    this.selectionHighlight = new Graphics();
    this.drawSelectionHighlight(false);
    this.addChild(this.selectionHighlight);

    // Body â€” animated sprite from spritesheet
    this.body = this.createBody(agent.tier, spritesheet);
    this.body.tint = accent === null ? 0xffffff : tintForAccent(accent);
    this.addChild(this.body);
    this.addChild(this.leisureProp);

    // Name label below feet
    this.nameLabel = new Text({ text: agent.name, style: NAME_STYLE });
    this.nameLabel.anchor.set(0.5, 0);
    this.nameLabel.y = 1;
    this.labels.addChild(this.nameLabel);
    if (accent !== null) {
      this.roomDot = new Graphics().circle(0, 0, 6).fill(accent)
        .stroke({ color: 0x243e70, width: 1 });
      this.roomDot.position.set(this.nameLabel.width / 2 + 9, this.nameLabel.y + 13);
      this.labels.addChild(this.roomDot);
    }
    this.activityLabel = new Text({
      text: ACTIVITY_LABELS.idle,
      style: { fontFamily: "Segoe UI, sans-serif", fontSize: 17, fontWeight: "700",
        fill: 0x284a81, stroke: { color: 0xffffff, width: 5 } },
    });
    this.activityLabel.anchor.set(0.5, 0);
    this.activityLabel.y = 27;
    this.labels.addChild(this.activityLabel);
    this.addChild(this.labels);

    // Status indicator above head
    this.statusIndicator = new Container();
    this.statusIndicator.y = -FRAME_SIZE * CHIBI_SCALE - 10;
    this.addChild(this.statusIndicator);

    // Speech bubble
    this.speechBubble = new SpeechBubble();
    this.speechBubble.y = -FRAME_SIZE - 8;
    this.addChild(this.speechBubble);

    // Animation FSM
    this.animController = new AnimationController(this);

    // Ticker for walk interpolation
    Ticker.shared.add(this.onTick, this);

    // Snap to initial grid position
    this.snapToGrid({ col: 0, row: 0 });
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Transition to a new status.
   * Walking is queued unless the status is error/offline.
   */
  setState(status: Status): void {
    if (this.animController.getStatus() !== status) this.animController.transition(status);
    this.activityLabel.text = ACTIVITY_LABELS[status] ?? "";
    this.activityLabel.style.fill = ACTIVITY_INK[status] ?? 0x284a81;
  }

  setDisconnected(tint: number): void {
    this.disconnectedTint = tint;
    this.body.tint = tint;
    this.activityLabel.text = "Chưa kết nối";
  }

  /** Precoloured Sol workstations need no room tint; disconnects still win. */
  get presentationTint(): number {
    return this.disconnectedTint ?? (this.agentId.startsWith("sol-") ? 0xffffff : this.body.tint);
  }

  /** A queued work status must not seat an actor while it is still walking. */
  isWorkingAtDesk(seat: GridPosition): boolean {
    const status = this.animController.getStatus();
    return !this.walkPoints.length && (status === "tool_use" || status === "thinking")
      && this.currentGridPos.col === seat.col && this.currentGridPos.row === seat.row;
  }

  setLeisure(activity: Leisure): void {
    this.setState("idle");
    this.leisure = activity;
    this.leisureTime = 0;
    this.activityLabel.text = LEISURE_LABEL[activity] + " · Demo";
    this.playAnimation(activity === "gaming" ? "typing" : "idle_stand");
    this.updateLeisure(0);
  }

  clearLeisure(): void {
    this.leisure = undefined;
    this.leisureProp.clear();
    this.body.position.set(0, 0);
    this.body.scale.y = CHIBI_SCALE;
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
    if (reduced) this.body.gotoAndStop(0);
    else this.body.play();
  }

  /** Keep names/status above desktop occluders without changing body depth or feet. */
  setLabelLayer(layer: Container, stationLabel?: { position: GridPosition; x: number; y: number }): void {
    layer.addChild(this.labels);
    this.stationLabel = stationLabel;
    this.syncLabels();
  }

  private syncLabels(): void {
    if (this.labels.parent === this) return;
    const station = this.stationLabel;
    const atStation = station && !this.walkPoints.length
      && this.currentGridPos.col === station.position.col && this.currentGridPos.row === station.position.row;
    this.labels.position.set(this.x + (atStation ? station.x : 0), this.y + (atStation ? station.y : 0));
  }

  private updateLeisure(delta: number): void {
    if (!this.leisure) return;
    this.leisureTime += delta;
    const phase = this.leisureTime / 1000;
    const wave = this.reduced ? 0 : Math.sin(phase * 3);
    this.leisureProp.clear();
    if (this.leisure === "sitting") {
      this.body.scale.y = CHIBI_SCALE * 0.86;
      this.leisureProp.ellipse(23, -104 - wave * 4, 11, 7).fill(0xe5edff);
      this.leisureProp.circle(21, -104 - wave * 4, 2).fill(0x51648d);
    } else if (this.leisure === "coffee") {
      const lift = Math.max(0, wave) * 15;
      this.leisureProp.roundRect(13, -48 - lift, 14, 13, 3).fill(0xffd582)
        .circle(28, -42 - lift, 4).stroke({ color: 0xffd582, width: 2 });
    } else if (this.leisure === "gaming" || this.leisure === "phone") {
      const color = this.leisure === "gaming" ? 0xf3b4f3 : 0x83e0f2;
      this.leisureProp.roundRect(9, -52 + wave * 3, 18, 11, 3).fill(color)
        .circle(14, -47 + wave * 3, 2).fill(0x3b4672).circle(22, -47 + wave * 3, 2).fill(0x3b4672);
    } else {
      this.leisureProp.roundRect(13, -108 - wave * 5, 24, 13, 4).fill(0xf7faff)
        .circle(20, -102 - wave * 5, 2).fill(0x5792bb).circle(29, -102 - wave * 5, 2).fill(0x5792bb);
    }
  }

  /**
   * Feed a multi-step path for walking.
   * Replaces any existing walk in progress.
   */
  walkAlongPath(path: GridPosition[], onArrive?: () => void): void {
    if (path.length === 0) {
      onArrive?.();
      return;
    }
    this.walkPath = [...path];
    this.walkPoints = path.map(({ col, row }) => {
      const point = isoToScreen(col, row);
      return { x: point.x + this.pixelOffset.x, y: point.y + this.pixelOffset.y };
    });
    this.walkOnArrive = onArrive ?? null;
    this.animController.walkStarted();
    this.syncLabels();
  }

  cancelWalk(): void {
    this.walkPath = [];
    this.walkPoints = [];
    this.walkOnArrive = null;
    this.animController.walkComplete();
  }

  /**
   * Begin walking to a single target tile.
   */
  walkTo(target: GridPosition, onArrive?: () => void): void {
    this.walkAlongPath([target], onArrive);
  }

  /** Display a speech bubble with auto-dismiss. Long text is truncated to 120 chars. */
  showSpeechBubble(text: string, durationMs?: number): void {
    const maxLen = 120;
    const display = text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
    const duration = durationMs ?? Math.max(3000, display.length * 50);
    this.speechBubble.show(display, duration);
  }

  /** Hide the speech bubble immediately */
  hideSpeechBubble(): void {
    this.speechBubble.hide();
  }

  /** Show the thinking indicator (three animated bouncing dots) */
  showThinkingIndicator(): void {
    this.clearStatusIndicator();

    const positions = [-12, 0, 12];
    const dots: Graphics[] = [];
    for (let i = 0; i < positions.length; i++) {
      const dot = new Graphics();
      dot.circle(0, 0, 6);
      dot.fill({ color: TIER_DOT_COLOR[this.tier] });
      dot.circle(0, 0, 6);
      dot.stroke({ color: TIER_DOT_STROKE[this.tier], width: 1 });
      dot.x = positions[i];
      dots.push(dot);
      this.statusIndicator.addChild(dot);
    }

    this.statusIndicator.visible = true;

    // Bouncing animation â€” staggered sine wave
    let elapsed = 0;
    const bounce = (ticker: Ticker): void => {
      if (document.hidden || this.reduced) return;
      elapsed += Math.min(ticker.deltaMS, 50) / 1000;
      for (let i = 0; i < dots.length; i++) {
        dots[i].y = -Math.abs(Math.sin((elapsed * 4) + i * 0.8)) * 4;
      }
    };
    this._thinkingBounce = bounce;
    Ticker.shared.add(bounce);
  }

  /** Hide the thinking indicator */
  hideThinkingIndicator(): void {
    this.clearStatusIndicator();
  }

  /**
   * Show a tool-use icon above the agent's head.
   * @param tool - 'terminal', 'file', or 'browser'
   */
  showToolIcon(tool: "terminal" | "file" | "browser"): void {
    this.clearStatusIndicator();

    const toolColors: Record<string, number> = {
      terminal: 0x2c3e50,
      file: 0x3498db,
      browser: 0xe67e22,
    };

    const icon = new Graphics();
    icon.roundRect(-12, -12, 24, 24, 4);
    icon.fill({ color: toolColors[tool] ?? 0x888888 });

    const label = new Text({
      text: tool === "terminal" ? ">" : tool === "file" ? "F" : "B",
      style: new TextStyle({
        fontSize: 12,
        fill: 0xffffff,
        fontFamily: "monospace",
      }),
    });
    label.anchor.set(0.5);
    icon.addChild(label);

    this.statusIndicator.addChild(icon);
    this.statusIndicator.visible = true;
  }

  /** Hide the tool icon */
  hideToolIcon(): void {
    this.clearStatusIndicator();
  }

  /** Show a checkmark for task_complete with 2s fade-out */
  showTaskComplete(): void {
    this.clearStatusIndicator();

    const check = new Graphics();
    check.moveTo(-8, 0);
    check.lineTo(-2, 6);
    check.lineTo(8, -6);
    check.stroke({ color: INDICATOR_COLORS.complete, width: 3 });
    this.statusIndicator.addChild(check);
    this.statusIndicator.visible = true;

    let elapsed = 0;
    const fade = (ticker: Ticker): void => {
      elapsed += ticker.deltaMS;
      const t = Math.min(elapsed / 2000, 1);
      this.statusIndicator.alpha = 1 - t;
      if (t >= 1) {
        Ticker.shared.remove(fade);
        this.clearStatusIndicator();
        this.statusIndicator.alpha = 1;
      }
    };
    Ticker.shared.add(fade);
  }

  /** Show an error icon above the agent */
  showError(): void {
    this.clearStatusIndicator();

    const icon = new Graphics();
    icon.circle(0, 0, 10);
    icon.fill({ color: INDICATOR_COLORS.error });

    const cross = new Graphics();
    cross.moveTo(-5, -5);
    cross.lineTo(5, 5);
    cross.moveTo(5, -5);
    cross.lineTo(-5, 5);
    cross.stroke({ color: 0xffffff, width: 2 });
    icon.addChild(cross);

    this.statusIndicator.addChild(icon);
    this.statusIndicator.visible = true;
  }

  /**
   * Highlight or de-highlight this agent (selected state).
   */
  setSelected(selected: boolean): void {
    this.drawSelectionHighlight(selected);
  }

  /**
   * Update the sprite to reflect the latest AgentState received from the backend.
   */
  update(agent: AgentState): void {
    this.nameLabel.text = agent.name;
    if (this.roomDot) this.roomDot.x = this.nameLabel.width / 2 + 9;
    this.tier = agent.tier;
    this.animController.transition(agent.status);
  }

  /**
   * Play a named animation from the spritesheet.
   * Called by AnimationController â€” do not invoke directly from outside.
   */
  playAnimation(name: string): void {
    if (this.spritesheet === null) return;

    const frames = this.spritesheet.animations[name];
    if (!frames || frames.length === 0) return;
    this.body.scale.x = (name.startsWith("walk_") ? this.walkFacing : 1) * CHIBI_SCALE;

    // Avoid restarting the same animation
    if (this.body.textures === frames) return;

    this.body.textures = frames;
    this.body.animationSpeed = name === "idle_stand" ? 0.045 : 0.12;
    if (this.reduced) this.body.gotoAndStop(0);
    else if (!this.body.playing) {
      this.body.play();
    }
  }

  /** Snap the sprite to a grid position without walking animation.
   *  Optional pixel offset prevents visual overlap when multiple agents share a tile. */
  snapToGrid(pos: GridPosition, pixelOffset?: { x: number; y: number }): void {
    this.currentGridPos = { ...pos };
    this.pixelOffset = pixelOffset ?? { x: 0, y: 0 };
    const screen = isoToScreen(pos.col, pos.row);
    this.x = screen.x + this.pixelOffset.x;
    this.y = screen.y + this.pixelOffset.y;
    this.zIndex = pos.col + pos.row;
    this.syncLabels();
  }

  /** Return the current grid position */
  getGridPosition(): GridPosition {
    return { ...this.currentGridPos };
  }

  /** @override â€” clean up ticker and children */
  override destroy(options?: Parameters<Container["destroy"]>[0]): void {
    Ticker.shared.remove(this.onTick, this);
    this.animController.destroy();
    this.speechBubble.destroy(options);
    this.labels.destroy({ children: true });
    super.destroy(options);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private readonly onTick = (ticker: Ticker): void => {
    if (document.hidden) return;
    if (this.leisure) this.updateLeisure(Math.min(ticker.deltaMS, 50));
    if (this.walkPath.length === 0) return;

    const budget = WALK_SPEED_PX * Math.min(ticker.deltaMS, 50) / 1000;
    const step = advanceWalk(this.position, this.walkPoints, budget, this.walkFacing);
    this.position.set(step.x, step.y);
    this.walkFacing = step.facing;
    if (step.moved) this.playAnimation(walkAnimationForDirection(step.dx, step.dy));
    if (step.consumed) {
      const reached = this.walkPath[step.consumed - 1];
      this.currentGridPos = { ...reached };
      this.zIndex = reached.col + reached.row;
      this.walkPath.splice(0, step.consumed);
      this.walkPoints.splice(0, step.consumed);
    }
    this.syncLabels();
    if (step.arrived) {
      this.animController.walkComplete();
      const callback = this.walkOnArrive;
      this.walkOnArrive = null;
      callback?.();
    }
  };

  private createBody(tier: Tier, spritesheet: Spritesheet | null): AnimatedSprite {
    if (spritesheet !== null) {
      const frames = spritesheet.animations["idle_stand"];
      if (frames && frames.length > 0) {
        const sprite = new AnimatedSprite(frames);
        sprite.anchor.set(0.5, 1);
        sprite.scale.set(CHIBI_SCALE);
        sprite.animationSpeed = 0.045;
        sprite.play();
        return sprite;
      }
    }

    // Fallback: single-frame coloured rectangle
    const fallbackTexture = this.createFallbackTexture(tier);
    const sprite = new AnimatedSprite([fallbackTexture]);
    sprite.anchor.set(0.5, 1);
    return sprite;
  }

  private createFallbackTexture(_tier: Tier): Texture {
    // RenderTexture creation requires an active renderer which may not be available
    // during construction. Use the built-in white texture as a safe fallback.
    return Texture.WHITE;
  }

  private drawSelectionHighlight(selected: boolean): void {
    this.selectionHighlight.clear();
    if (!selected) return;

    // Isometric ellipse outline at the agent's feet
    this.selectionHighlight.ellipse(0, 0, 36, 18);
    this.selectionHighlight.stroke({ color: 0x00aaff, width: 2, alpha: 0.85 });
  }

  private clearStatusIndicator(): void {
    if (this._thinkingBounce !== null) {
      Ticker.shared.remove(this._thinkingBounce);
      this._thinkingBounce = null;
    }
    this.statusIndicator.removeChildren();
    this.statusIndicator.visible = false;
  }
}
