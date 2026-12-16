import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TIMING } from './shops.constants';
import { ShopsService } from './shops.service';

/** Passage régulier : commandes sans réponse expirées, courses de livraison lancées à l'heure prévue */
@Injectable()
export class ShopsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ShopsScheduler.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly shops: ShopsService) {}

  onModuleInit(): void {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => void this.run(), Number(process.env.SHOPS_TICK_MS ?? TIMING.tickMs));
  }

  private async run(): Promise<void> {
    try {
      await this.shops.tick();
    } catch (e) {
      this.log.error((e as Error).message);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}
