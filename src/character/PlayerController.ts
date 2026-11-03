import * as THREE from 'three';
import type { ArmActionState } from './ProceduralRig';
import {
  CATWALK,
  CRATE_SIZE,
  KILL_PLATFORM,
  KILL_STEP,
  LADDER_X,
  SLUICE_GATE_X,
  WORLD_MAX_X,
  WORLD_MIN_X,
  sampleGroundY,
  sampleWaterDepth,
} from '../world/LevelBuilder';
import type { Hazards } from '../world/Hazards';

export interface PlayerInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  run: boolean;
  jumpPressed: boolean;
  interactHeld: boolean;
  interactPressed: boolean;
}

export class PlayerController {
  public x = 2.2;
  public y = sampleGroundY(2.2);
  public vx = 0;
  public vy = 0;
  public facing = 1;
  public grounded = true;
  public crouching = false;
  public onLadder = false;
  public grabbingCrate = false;
  public grabSide: -1 | 1 = -1; // -1 standing left of crate, +1 standing right of crate
  public armState: ArmActionState = 'normal';
  public actionTarget: { x: number; y: number } | null = null;
  public waterDepth = 0;
  public speedRatio = 0;
  public checkpointX = 2.2;
  public checkpointZone = 1;
  public lanternDetached = false;

  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private leverPoseTimer = 0;
  private ledgeClimbTimer = 0;
  private ledgeStartX = 0;
  private ledgeStartY = 0;
  private ledgeEndX = 0;
  private ledgeEndY = 0;

  private readonly gravity = 22.0;
  private readonly jumpVel = 8.25;
  private readonly halfWidth = 0.25;

  public reset(x: number): void {
    this.x = x;
    this.y = sampleGroundY(x);
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.grounded = true;
    this.crouching = false;
    this.onLadder = false;
    this.grabbingCrate = false;
    this.armState = 'normal';
    this.actionTarget = null;
    this.waterDepth = sampleWaterDepth(x, this.y);
    this.speedRatio = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.leverPoseTimer = 0;
    this.ledgeClimbTimer = 0;
    this.lanternDetached = false;
  }

  public updateCheckpoints(): void {
    if (this.x >= 159.0 && this.checkpointZone < 5) {
      this.checkpointZone = 5;
      this.checkpointX = 159.2;
    } else if (this.x >= 123.0 && this.checkpointZone < 4) {
      this.checkpointZone = 4;
      this.checkpointX = 123.2;
    } else if (this.x >= 83.0 && this.checkpointZone < 3) {
      this.checkpointZone = 3;
      this.checkpointX = 83.2;
    } else if (this.x >= 43.0 && this.checkpointZone < 2) {
      this.checkpointZone = 2;
      this.checkpointX = 43.2;
    }
  }

  public isNearCrate(hazards: Hazards): boolean {
    if (!this.grounded || this.onLadder) return false;
    const distX = Math.abs(this.x - hazards.crateX);
    const onCrateHeight = Math.abs(this.y - hazards.crateY) < 0.35;
    return onCrateHeight && distX > CRATE_SIZE * 0.42 && distX < CRATE_SIZE * 0.5 + 0.62;
  }

  public isNearBreaker(hazards: Hazards): boolean {
    if (hazards.breakerPulled) return false;
    return Math.abs(this.x - hazards.breakerPos.x) < 1.15 && Math.abs(this.y - CATWALK.topY) < 0.45;
  }

  public isNearKillSwitch(hazards: Hazards): boolean {
    if (hazards.killPulled) return false;
    return Math.abs(this.x - hazards.killSwitchPos.x) < 1.25 && Math.abs(this.y - KILL_PLATFORM.topY) < 0.45;
  }

  public isNearLadder(): boolean {
    return Math.abs(this.x - LADDER_X) < 0.72 && this.y < KILL_PLATFORM.topY + 0.15;
  }

  public step(
    dt: number,
    input: PlayerInput,
    hazards: Hazards,
    mode: 'playing' | 'title' | 'ending_silence' | 'ending_undertow' | 'respawning',
    onTriggerBreaker: () => void,
    onTriggerKillSwitch: () => void,
    onEnteredUndertow: () => void
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    if (mode === 'title' || mode === 'respawning' || mode === 'ending_silence') {
      this.vx *= Math.exp(-safeDt * 12);
      this.waterDepth = sampleWaterDepth(this.x, this.y);
      this.speedRatio = 0;
      if (this.leverPoseTimer > 0) {
        this.leverPoseTimer = Math.max(0, this.leverPoseTimer - safeDt);
        this.armState = 'lever';
      } else {
        this.armState = 'normal';
        this.actionTarget = null;
      }
      return;
    }

    // Autonomous final wade downward into deep water for Ending B ("UNDERTOW")
    if (mode === 'ending_undertow') {
      this.facing = 1;
      this.crouching = false;
      this.grabbingCrate = false;
      const targetEnd = 185.35;
      if (this.x < targetEnd) {
        this.vx = THREE.MathUtils.lerp(this.vx, 0.92, safeDt * 3.0);
        this.x = Math.min(targetEnd, this.x + this.vx * safeDt);
      } else {
        this.vx *= Math.exp(-safeDt * 3.0);
      }
      this.y = sampleGroundY(this.x);
      this.grounded = true;
      this.waterDepth = sampleWaterDepth(this.x, this.y);
      this.speedRatio = Math.abs(this.vx) / 3.4;
      this.armState = this.waterDepth > 0.25 ? 'wade' : 'normal';
      this.actionTarget = null;
      // Release lantern to float gently as the player wades beneath the black tide
      if (this.waterDepth >= 1.18) {
        this.lanternDetached = true;
      }
      return;
    }

    // Smooth ledge climb animation override
    if (this.ledgeClimbTimer > 0) {
      this.ledgeClimbTimer = Math.max(0, this.ledgeClimbTimer - safeDt);
      const p = 1.0 - this.ledgeClimbTimer / 0.28;
      const ease = 1 - Math.pow(1 - p, 2);
      this.x = THREE.MathUtils.lerp(this.ledgeStartX, this.ledgeEndX, ease);
      this.y = THREE.MathUtils.lerp(this.ledgeStartY, this.ledgeEndY, Math.min(1, ease * 1.15));
      this.vx = 0;
      this.vy = 0;
      this.grounded = false;
      this.armState = 'climb';
      this.actionTarget = { x: this.ledgeEndX, y: this.ledgeEndY - 0.12 };
      if (this.ledgeClimbTimer <= 0) {
        this.y = this.ledgeEndY;
        this.grounded = true;
        this.armState = 'normal';
      }
      return;
    }

    if (this.leverPoseTimer > 0) {
      this.leverPoseTimer = Math.max(0, this.leverPoseTimer - safeDt);
    }

    // Check interactive lever switches first
    if (input.interactPressed || input.interactHeld) {
      if (this.isNearBreaker(hazards) && input.interactPressed) {
        this.facing = 1;
        this.leverPoseTimer = 0.55;
        this.armState = 'lever';
        this.actionTarget = { x: hazards.breakerPos.x, y: hazards.breakerPos.y };
        onTriggerBreaker();
      } else if (this.isNearKillSwitch(hazards) && input.interactPressed) {
        this.facing = 1;
        this.leverPoseTimer = 0.65;
        this.armState = 'lever';
        this.actionTarget = { x: hazards.killSwitchPos.x, y: hazards.killSwitchPos.y };
        onTriggerKillSwitch();
      }
    }

    // Ladder climbing in Zone 5 leading to Master Kill-Switch platform
    if (!this.onLadder && this.isNearLadder() && input.up && !this.grabbingCrate) {
      this.onLadder = true;
      this.x = LADDER_X - 0.18;
      this.vx = 0;
      this.vy = 0;
      this.facing = 1;
    }

    if (this.onLadder) {
      const climbDir = (input.up ? 1 : 0) - (input.down ? 1 : 0);
      this.vy = climbDir * 2.85;
      this.y += this.vy * safeDt;
      this.x = LADDER_X - 0.18;
      this.armState = 'climb';
      this.actionTarget = { x: LADDER_X, y: this.y + 1.38 };
      this.grounded = false;
      this.waterDepth = 0;
      this.speedRatio = Math.abs(climbDir) * 0.5;
      if (this.y >= KILL_PLATFORM.topY) {
        this.y = KILL_PLATFORM.topY;
        this.x = KILL_PLATFORM.left + 0.35;
        this.vy = 0;
        this.onLadder = false;
        this.grounded = true;
        this.armState = 'normal';
      } else if (this.y <= sampleGroundY(LADDER_X) + 0.05) {
        this.y = sampleGroundY(LADDER_X);
        this.vy = 0;
        this.onLadder = false;
        this.grounded = true;
        this.armState = 'normal';
      } else if (input.jumpPressed || (input.left && Math.abs(climbDir) === 0)) {
        this.onLadder = false;
        this.vx = input.left ? -2.2 : 0;
        this.vy = input.jumpPressed ? 5.2 : 0;
        this.armState = 'normal';
      }
      return;
    }

    // Move axis
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (moveDir !== 0 && !this.grabbingCrate) {
      this.facing = moveDir;
    }

    // Grabbing / pushing / pulling the Zone 2 counterweight crate
    if (input.interactHeld && this.isNearCrate(hazards) && !this.grabbingCrate) {
      this.grabbingCrate = true;
      this.grabSide = this.x < hazards.crateX ? -1 : 1;
      this.facing = this.grabSide === -1 ? 1 : -1;
      this.crouching = false;
    } else if (!input.interactHeld || !this.grounded) {
      this.grabbingCrate = false;
    }

    this.waterDepth = sampleWaterDepth(this.x, this.y);
    const wadeFactor = this.waterDepth > 0.14
      ? THREE.MathUtils.clamp(1.0 - (this.waterDepth - 0.12) * 0.62, 0.42, 1.0)
      : 1.0;

    if (this.grabbingCrate) {
      const targetVx = moveDir * 1.65;
      this.vx += (targetVx - this.vx) * (1 - Math.exp(-safeDt * 12));
      const pushed = hazards.pushCrate(this.vx * safeDt);
      if (Math.abs(moveDir) > 0 && Math.abs(pushed) < 0.0001) {
        this.vx = 0;
      }
      this.x = hazards.crateX + this.grabSide * (CRATE_SIZE * 0.5 + 0.34);
      const isPushing = (this.grabSide === -1 && moveDir > 0) || (this.grabSide === 1 && moveDir < 0);
      this.armState = isPushing ? 'push' : 'pull';
      this.actionTarget = {
        x: hazards.crateX + this.grabSide * (CRATE_SIZE * 0.5 - 0.02),
        y: hazards.crateY + 0.94,
      };
      this.speedRatio = Math.abs(this.vx) / 3.4;
    } else {
      this.crouching = input.down && this.grounded && this.waterDepth < 0.35;
      const baseSpeed = this.crouching ? 1.8 : input.run ? 6.0 : 3.5;
      const targetVx = moveDir * baseSpeed * wadeFactor;
      const accelRate = moveDir !== 0 ? (this.grounded ? 11.5 : 5.2) : (this.grounded ? 14.0 : 3.0);
      this.vx += (targetVx - this.vx) * (1 - Math.exp(-safeDt * accelRate));
      if (Math.abs(this.vx) < 0.02 && moveDir === 0) this.vx = 0;
      this.speedRatio = Math.min(1, Math.abs(this.vx) / 5.8);

      if (this.leverPoseTimer <= 0) {
        this.armState = this.waterDepth > 0.25 ? 'wade' : 'normal';
        this.actionTarget = null;
      }
    }

    // Coyote time & jump input buffering for crisp, weighty jumping
    if (this.grounded) {
      this.coyoteTimer = 0.11;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - safeDt);
    }
    if (input.jumpPressed && !this.grabbingCrate && !this.crouching) {
      this.jumpBufferTimer = 0.12;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - safeDt);
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      const jumpScale = this.waterDepth > 0.45 ? 0.72 : 1.0;
      this.vy = this.jumpVel * jumpScale;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // Integrate horizontal & vertical motion
    const prevX = this.x;
    const prevY = this.y;
    this.x += this.vx * safeDt;

    if (!this.grounded) {
      this.vy -= this.gravity * safeDt;
      this.y += this.vy * safeDt;
    }

    // Horizontal solid blockers: Zone 2 closed Sluice Gate & crate side collision
    if (hazards.gateBottomY < 1.95 && prevX <= SLUICE_GATE_X - 0.45 && this.x > SLUICE_GATE_X - 0.48) {
      this.x = SLUICE_GATE_X - 0.48;
      this.vx = 0;
    }

    // Crate horizontal body collision when not grabbing & standing beside it
    if (!this.grabbingCrate) {
      const cLeft = hazards.crateX - CRATE_SIZE * 0.5;
      const cRight = hazards.crateX + CRATE_SIZE * 0.5;
      const cTop = hazards.crateY + CRATE_SIZE;
      if (this.y < cTop - 0.28) {
        if (prevX <= cLeft - this.halfWidth + 0.06 && this.x > cLeft - this.halfWidth) {
          this.x = cLeft - this.halfWidth;
          this.vx = 0;
        } else if (prevX >= cRight + this.halfWidth - 0.06 && this.x < cRight + this.halfWidth) {
          this.x = cRight + this.halfWidth;
          this.vx = 0;
        }
      }
    }

    this.x = THREE.MathUtils.clamp(this.x, WORLD_MIN_X, WORLD_MAX_X);

    // Resolve walkable surfaces (ground + crate top + catwalk + kill platform + step)
    const surfaces: Array<{ left: number; right: number; topY: number }> = [
      { left: hazards.crateX - CRATE_SIZE * 0.5, right: hazards.crateX + CRATE_SIZE * 0.5, topY: hazards.crateY + CRATE_SIZE },
      { left: CATWALK.left, right: CATWALK.right, topY: CATWALK.topY },
      { left: KILL_STEP.left, right: KILL_STEP.right, topY: KILL_STEP.topY },
      { left: KILL_PLATFORM.left, right: KILL_PLATFORM.right, topY: KILL_PLATFORM.topY },
    ];

    let supportY = sampleGroundY(this.x);
    for (const s of surfaces) {
      if (this.x >= s.left - 0.14 && this.x <= s.right + 0.14) {
        // Land on top only if descending from above (or already standing on it)
        if (prevY >= s.topY - 0.22 && this.y <= s.topY + 0.12 && this.vy <= 0.1) {
          supportY = Math.max(supportY, s.topY);
        }
      }
    }

    if (this.y <= supportY + (this.grounded ? 0.16 : 0.04) && this.vy <= 0.05) {
      this.y = supportY;
      this.vy = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Smooth automatic ledge grab & mantle when jumping close to a higher lip
    if (!this.grounded && this.vy > -4.5) {
      for (const s of surfaces) {
        const heightDiff = s.topY - this.y;
        if (heightDiff > 0.22 && heightDiff < 1.15) {
          const nearLeft = this.facing > 0 && Math.abs(this.x - s.left) < 0.52;
          const nearRight = this.facing < 0 && Math.abs(this.x - s.right) < 0.52;
          if (nearLeft || nearRight) {
            this.ledgeClimbTimer = 0.28;
            this.ledgeStartX = this.x;
            this.ledgeStartY = this.y;
            this.ledgeEndX = nearLeft ? s.left + 0.32 : s.right - 0.32;
            this.ledgeEndY = s.topY;
            this.vx = 0;
            this.vy = 0;
            break;
          }
        }
      }
    }

    this.waterDepth = sampleWaterDepth(this.x, this.y);
    this.updateCheckpoints();

    // Ending B physical trigger: walking right past the pier drop into the black ocean
    if (this.x >= 180.6 && !hazards.killPulled) {
      onEnteredUndertow();
    }
  }
}
