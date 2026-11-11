import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { InquiriesService } from './inquiries.service';
import {
  CreateInquiryDto,
  AssignInquiryDto,
  ChangeInquiryStatusDto,
  CreateInquiryOptionDto,
  ConvertInquiryToSaleDto,
} from './dto/inquiry.dto';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { InquiryStatus } from '@prisma/client';

@ApiTags('Inquiries')
@Controller('inquiries')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class InquiriesController {
  constructor(private readonly inquiriesService: InquiriesService) {}

  @Get()
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'List inquiries with filters and overdue indicator (INQ-08)' })
  findAll(
    @Query() query: PaginationQueryDto,
    @Query('status') status?: InquiryStatus,
    @Query('assignedTo') assignedTo?: string,
    @Query('myInquiries') myInquiries?: boolean,
    @CurrentUser() user?: any,
  ) {
    return this.inquiriesService.findAll(
      { ...query, status, assignedTo, myInquiries: Boolean(myInquiries) },
      user,
    );
  }

  @Post()
  @RequirePermission('INQUIRIES', 'CREATE')
  @ApiOperation({ summary: 'Register a new inquiry (INQ-01)' })
  create(
    @Body() dto: CreateInquiryDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.inquiriesService.create(dto, userId);
  }

  @Get(':id')
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'Get inquiry details and flight options' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.inquiriesService.findOne(id);
  }

  @Post(':id/assign')
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Assign or self-assign inquiry (INQ-03)' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignInquiryDto,
    @CurrentUser() user: any,
  ) {
    return this.inquiriesService.assign(id, dto, user);
  }

  @Post(':id/status')
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Change inquiry status according to state machine (INQ-06)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeInquiryStatusDto,
    @CurrentUser('role') role: any,
  ) {
    return this.inquiriesService.changeStatus(id, dto, role);
  }

  @Post(':id/options')
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Record a flight option (INQ-04)' })
  addOption(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateInquiryOptionDto,
  ) {
    return this.inquiriesService.addOption(id, dto);
  }

  @Get(':id/preview-options')
  @RequirePermission('INQUIRIES', 'READ')
  @ApiOperation({ summary: 'Preview options message and check Telegram status (INQ-05, INQ-09)' })
  previewOptions(@Param('id', ParseUUIDPipe) id: string) {
    return this.inquiriesService.previewOptions(id);
  }

  @Post(':id/send-options')
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Send flight options to customer via Telegram (INQ-05)' })
  sendOptions(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.inquiriesService.sendOptions(id, userId);
  }

  @Post(':id/convert')
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Convert inquiry to a sale (INQ-07)' })
  convertToSale(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertInquiryToSaleDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.inquiriesService.convertToSale(id, dto, userId);
  }
}

@ApiTags('Airports')
@Controller('airports')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AirportsController {
  constructor(private readonly inquiriesService: InquiriesService) {}

  @Get()
  @ApiOperation({ summary: 'Search airports by IATA code or city name (INQ-02)' })
  search(@Query('q') q?: string) {
    return this.inquiriesService.searchAirports(q);
  }
}

