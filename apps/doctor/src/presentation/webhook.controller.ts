import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { isValidSignature, parseWebhook, verifySubscription } from '@agents/whatsapp';
import { HandleInboundMessage } from '../application/handle-inbound.use-case';
import { CONFIG, type Config } from '../config';

/** The URL saved in Meta's app dashboard: GET for the handshake, POST for every message. */
@Controller('webhook')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly handle: HandleInboundMessage,
  ) {}

  @Get()
  verify(@Query() query: Record<string, unknown>) {
    const challenge = verifySubscription(query, this.config.WHATSAPP_VERIFY_TOKEN);
    if (challenge === null) throw new ForbiddenException();
    return challenge;
  }

  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    if (!isValidSignature(req.rawBody, signature, this.config.WHATSAPP_APP_SECRET)) {
      throw new UnauthorizedException('Invalid signature');
    }
    let parsed;
    try {
      parsed = parseWebhook(req.body);
    } catch {
      throw new BadRequestException('Unexpected payload');
    }
    const outcomes: string[] = [];
    for (const msg of parsed.messages) {
      try {
        outcomes.push(await this.handle.execute(msg));
      } catch (err) {
        // The message stays RECEIVED in the journal; we still answer 200 so Meta does not
        // resend it in a loop, and nothing is sent twice.
        this.logger.error(
          `Message ${msg.id} failed: ${err instanceof Error ? err.stack : String(err)}`,
        );
        outcomes.push('error');
      }
    }
    for (const s of parsed.statuses.filter((x) => x.status === 'failed')) {
      this.logger.warn(`Delivery report: ${s.messageId} failed (${s.errorCodes.join(',')})`);
    }
    return { received: parsed.messages.length, outcomes };
  }
}
