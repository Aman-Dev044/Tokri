import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RiderOnboardingService } from './rider-onboarding.service';

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Turns on delivery-partner applications whose random activation time has
 * come (see `RiderOnboardingService.activateDue`). Once a minute, so an
 * application activates within a minute of its drawn time.
 *
 * Not started under `NODE_ENV=test` — specs call `activateDue` directly,
 * the same arrangement as the assignment sweeper.
 */
@Injectable()
export class RiderActivationSweeperService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RiderActivationSweeperService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly onboarding: RiderOnboardingService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (this.config.getOrThrow<string>('env') === 'test') return;
    this.timer = setInterval(() => void this.tick(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    // A slow pass must not overlap the next one.
    if (this.running) return;
    this.running = true;
    try {
      const activated = await this.onboarding.activateDue();
      if (activated > 0) this.logger.log(`Activated ${activated} delivery partner(s)`);
    } catch (error) {
      this.logger.error(
        `Rider activation sweep failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
