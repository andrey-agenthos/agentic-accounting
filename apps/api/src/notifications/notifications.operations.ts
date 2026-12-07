import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { notificationsList, notificationsMark, notificationsPreferences, notificationsSetPreferences, notificationsUnread } from '@sp/contracts';
import { OperationRegistry } from '../platform/operations';
import { NotificationsService } from './notifications.service';

/** Every signed-in role reads and manages its own notifications; the rows are the caller's by construction. */
@Injectable()
export class NotificationsOperations implements OnModuleInit {
  constructor(
    @Inject(OperationRegistry) private readonly registry: OperationRegistry,
    @Inject(NotificationsService) private readonly service: NotificationsService,
  ) {}

  onModuleInit(): void {
    const r = this.registry;
    const s = this.service;
    r.scoped(notificationsList, (ctx, { body }) => s.list(ctx, body));
    r.scoped(notificationsUnread, (ctx) => s.unread(ctx));
    r.scoped(notificationsMark, (ctx, { body }) => s.mark(ctx, body.action, body.ids));
    r.scoped(notificationsPreferences, (ctx) => s.preferences(ctx));
    r.scoped(notificationsSetPreferences, (ctx, { body }) => s.setPreferences(ctx, body.items));
  }
}
