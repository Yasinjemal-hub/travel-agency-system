import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AirportsService } from './airports.service';
import { AirportListQueryDto, AirportSearchQueryDto, ChangeAirportStatusDto, CreateAirportDto, UpdateAirportDto } from './dto/airport.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { hasPermission } from '../../common/constants/permissions.matrix';

/**
 * Reading: every authenticated role (active airports only). Writing and seeing inactive airports:
 * administrators (AIRPORTS CREATE/UPDATE). Mutations are audited by the global AuditInterceptor.
 */
@ApiTags('Airports')
@Controller('airports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class AirportsController {
  constructor(private readonly airports: AirportsService) {}

  private canSeeInactive = (user: any) => hasPermission(user.role, 'AIRPORTS', 'UPDATE');

  @Post()
  @RequirePermission('AIRPORTS', 'CREATE')
  @ApiOperation({ summary: 'Create an airport (administrators)' })
  create(@Body() dto: CreateAirportDto) {
    return this.airports.create(dto);
  }

  @Get()
  @RequirePermission('AIRPORTS', 'READ')
  @ApiOperation({ summary: 'List airports with pagination and filters' })
  list(@Query() q: AirportListQueryDto, @CurrentUser() user: any) {
    return this.airports.list(q, this.canSeeInactive(user));
  }

  // Declared before ':id' so "search" is never parsed as an id.
  @Get('search')
  @RequirePermission('AIRPORTS', 'READ')
  @ApiOperation({ summary: 'Search airports by name, IATA/ICAO code, city or country' })
  search(@Query() q: AirportSearchQueryDto, @CurrentUser() user: any) {
    return this.airports.search(q, this.canSeeInactive(user));
  }

  @Get(':id')
  @RequirePermission('AIRPORTS', 'READ')
  @ApiOperation({ summary: 'Get an airport by id' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.airports.get(id, this.canSeeInactive(user));
  }

  @Patch(':id')
  @RequirePermission('AIRPORTS', 'UPDATE')
  @ApiOperation({ summary: 'Update an airport (administrators)' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAirportDto, @Req() req: any) {
    req.auditBefore = await this.airports.get(id, true);
    return this.airports.update(id, dto);
  }

  @Patch(':id/status')
  @RequirePermission('AIRPORTS', 'UPDATE')
  @ApiOperation({ summary: 'Activate or deactivate an airport (administrators)' })
  async setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeAirportStatusDto, @Req() req: any) {
    req.auditBefore = await this.airports.get(id, true);
    return this.airports.setStatus(id, dto.isActive);
  }
}
