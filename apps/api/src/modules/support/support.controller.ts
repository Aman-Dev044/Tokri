import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Role } from '../../common/constants/roles.enum';
import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Paginated } from '../../common/dto/paginated';
import {
  CreateTicketDto,
  FaqQueryDto,
  ListTicketsQueryDto,
  ReplaceFaqsDto,
  TicketMessageDto,
} from './dto';
import { FaqView, SupportFaqsService } from './faqs.service';
import { SupportService, TicketDetail, TicketRow } from './support.service';

/**
 * Help & Support and Live Chat, for every app: customer, rider and store.
 *
 * No `@Roles` on the ticket routes on purpose — any signed-in user may
 * ask for help, and each ticket is filtered to the user who opened it.
 * (A `@Roles` list that named STAFF would also have to name a store
 * permission, and asking for help needs none.)
 */
@ApiTags('support')
@Controller('support')
export class SupportController {
  constructor(
    private readonly support: SupportService,
    private readonly faqs: SupportFaqsService,
  ) {}

  @Public()
  @Get('faqs')
  @ApiOperation({
    summary: 'Help-centre questions and answers',
    description:
      'Public. `?audience=customer|delivery|vendor` returns that app’s questions plus the ' +
      'shared ones; `?q=` searches question and answer text.',
  })
  listFaqs(@Query() query: FaqQueryDto): Promise<FaqView[]> {
    return this.faqs.list(query);
  }

  @ApiBearerAuth()
  @Get('tickets')
  @ApiOperation({
    summary: 'Your support tickets, newest activity first',
    description: '`?status=` (or `?state=`) `open|closed` filters. `awaitingYou` is true when support replied last.',
  })
  list(
    @CurrentUser() actor: JwtUser,
    @Query() query: ListTicketsQueryDto,
  ): Promise<Paginated<TicketRow>> {
    return this.support.list(actor, query);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('tickets')
  @ApiOperation({
    summary: 'Open a support ticket (start a live chat)',
    description:
      '`message` is the first chat message. With `orderId`, the order must be yours ' +
      '(as its customer, store or rider) — anyone else’s is a 404. At most 10 open tickets.',
  })
  @ApiConflictResponse({ description: 'Too many open tickets.' })
  create(
    @CurrentUser() actor: JwtUser,
    @Body() dto: CreateTicketDto,
  ): Promise<TicketDetail> {
    return this.support.create(actor, dto);
  }

  @ApiBearerAuth()
  @Get('tickets/:id')
  @ApiOperation({ summary: 'One of your tickets, with the whole conversation' })
  @ApiNotFoundResponse({ description: 'No such ticket of yours.' })
  findOne(
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
  ): Promise<TicketDetail> {
    return this.support.findOne(actor, id);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('tickets/:id/messages')
  @ApiOperation({
    summary: 'Send a chat message on your ticket',
    description: 'Replying on a resolved ticket reopens it. A closed ticket is a 409.',
  })
  @ApiNotFoundResponse({ description: 'No such ticket of yours.' })
  @ApiConflictResponse({ description: 'Ticket is closed.' })
  reply(
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: TicketMessageDto,
  ): Promise<TicketDetail> {
    return this.support.reply(actor, id, dto);
  }
}

/** The admin side of the help centre. Replies to tickets stay in `/admin/ops/issues`. */
@ApiTags('admin/support')
@ApiBearerAuth()
@Controller('admin/support')
@Roles(Role.ADMIN)
export class AdminSupportController {
  constructor(private readonly faqs: SupportFaqsService) {}

  @Get('faqs')
  @ApiOperation({ summary: 'Every help-centre question, for every app' })
  list(): Promise<FaqView[]> {
    return this.faqs.list();
  }

  @Put('faqs')
  @ApiOperation({
    summary: 'Replace the help-centre questions',
    description: 'A full replacement, in display order. Until the first save the built-in set is served.',
  })
  replace(
    @CurrentUser() actor: JwtUser,
    @Body() dto: ReplaceFaqsDto,
  ): Promise<FaqView[]> {
    return this.faqs.replace(dto.faqs, actor);
  }
}
