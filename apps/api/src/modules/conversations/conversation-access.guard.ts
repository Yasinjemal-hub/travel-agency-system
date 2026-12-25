import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { ConversationsService } from './conversations.service';

/**
 * Access check for the live stream of one chat. It has to be a guard: Nest answers an error thrown inside an SSE handler with
 * "200" and an error event, while a guard refuses with an ordinary 404 before the stream opens.
 */
@Injectable()
export class ConversationAccessGuard implements CanActivate {
  constructor(private readonly conversations: ConversationsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const { user, params } = ctx.switchToHttp().getRequest();
    if (isUUID(params.id)) await this.conversations.assertCanSee({ id: user.id, role: user.role }, params.id); // else: the id pipe answers 400
    return true;
  }
}
