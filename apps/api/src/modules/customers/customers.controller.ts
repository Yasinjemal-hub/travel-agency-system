import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CustomersService } from './customers.service';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  MergeCustomersDto,
  CustomerFilterDto,
} from './dto/customer.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@ApiTags('Customers')
@Controller('customers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'List and search customers (CUS-03)' })
  findAll(
    @Query() query: PaginationQueryDto,
    @Query() filters: CustomerFilterDto,
  ) {
    return this.customersService.findAll({ ...query, ...filters });
  }

  @Post()
  @RequirePermission('CUSTOMERS', 'CREATE')
  @ApiOperation({ summary: 'Create new customer profile (CUS-01, CUS-02)' })
  create(
    @Body() dto: CreateCustomerDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.customersService.create(dto, userId);
  }

  @Get(':id')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Get customer profile with tabs and status (CUS-04, CUS-05)' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.findOne(id);
  }

  @Patch(':id')
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Update customer profile or deactivate (CUS-01, CUS-06)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(id, dto);
  }

  @Delete(':id')
  @RequirePermission('CUSTOMERS', 'DELETE')
  @ApiOperation({ summary: 'Deactivate or hard delete customer (CUS-06)' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('role') role: UserRole,
  ) {
    return this.customersService.remove(id, role);
  }

  @Get(':id/timeline')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Get customer activity timeline (CUS-04)' })
  getTimeline(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.getTimeline(id);
  }

  @Post(':id/telegram-link-code')
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Generate Telegram 7-day deep-link code (CUS-05, TG-02)' })
  generateTelegramLinkCode(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.generateTelegramLinkCode(id);
  }

  @Delete(':id/telegram-link')
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Unlink Telegram chat from customer' })
  unlinkTelegram(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.unlinkTelegram(id);
  }

  @Post('merge')
  @RequirePermission('CUSTOMERS', 'UPDATE')
  @ApiOperation({ summary: 'Merge two duplicate customer records (CUS-07)' })
  merge(@Body() dto: MergeCustomersDto) {
    return this.customersService.merge(dto);
  }
}

