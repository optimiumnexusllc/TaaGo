import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { ServerOptions } from 'socket.io';

/**
 * Socket.IO partagé entre plusieurs instances de l'API via Redis : un passager
 * connecté à l'instance A reçoit l'évènement émis par l'instance B.
 */
export class RedisIoAdapter extends IoAdapter {
  private factory?: ReturnType<typeof createAdapter>;
  constructor(app: INestApplicationContext, private readonly url: string) {
    super(app);
  }
  async connect() {
    const pub = new Redis(this.url);
    const sub = pub.duplicate();
    this.factory = createAdapter(pub, sub);
    Logger.log('Temps réel partagé via Redis', 'Realtime');
  }
  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, { ...options, pingInterval: 20_000, pingTimeout: 25_000 });
    if (this.factory) server.adapter(this.factory);
    return server;
  }
}
