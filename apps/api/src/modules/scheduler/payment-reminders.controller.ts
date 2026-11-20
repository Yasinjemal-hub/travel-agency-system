import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentRemindersService } from './payment-reminders.service';

@ApiTags('Payment reminders')
@Controller('sales/:saleId/payment-reminders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class PaymentRemindersController {
  constructor(
    private readonly reminders: PaymentRemindersService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermission('PAYMENTS', 'READ')
  @ApiOperation({ summary: 'Reminder history of a sale: which reminders were scheduled and what became of each message' })
  async history(@Param('saleId', ParseUUIDPipe) saleId: string, @CurrentUser() user: { id: string; role: UserRole }) {
    const sale = await this.prisma.sale.findUnique({ where: { id: saleId }, select: { id: true, salesAgentId: true, paymentDueDate: true } });
    // A sales agent sees only their own sales; to everyone else's they get "not found", not "forbidden".
    if (!sale || (user.role === UserRole.SALES_AGENT && sale.salesAgentId !== user.id)) throw new NotFoundException(`Sale with ID ${saleId} not found`);
    return { paymentDueDate: sale.paymentDueDate ? sale.paymentDueDate.toISOString().slice(0, 10) : null, ...(await this.reminders.historyFor(saleId)) };
  }
}
