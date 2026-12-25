import { Body, Controller, Get, HttpCode, HttpStatus, Header, Module, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';
import { ReferenceService } from '../../common/references/reference.service';
import { AirportsModule } from '../airports/airports.module';
import { AirportsService } from '../airports/airports.service';
import { PublicAirportQueryDto, PublicInquiryDto, TrackInquiryDto } from './public-inquiry.dto';
import { PublicInquiriesService } from './public-inquiries.service';

/** CR-001: the website pages that need no account. Public by design; see route-protection.spec for what guards each route. */
@ApiTags('Website (public)')
@Controller('public')
export class PublicInquiriesController {
  constructor(
    private readonly service: PublicInquiriesService,
    private readonly airports: AirportsService,
  ) {}

  @Get('agency')
  @RateLimit({ scope: 'public-agency', limit: 120, windowSeconds: 300 })
  @ApiOperation({ summary: 'Agency name and phone, and whether online requests are open' })
  agency() {
    return this.service.agency();
  }

  @Get('airports')
  @RateLimit({ scope: 'public-airports', limit: 200, windowSeconds: 300 })
  @ApiOperation({ summary: 'Airport search for the request form (INQ-02)' })
  async airportSearch(@Query() query: PublicAirportQueryDto) {
    const rows = await this.airports.search({ q: query.q, limit: 10 } as Parameters<AirportsService['search']>[0], false);
    return rows.map(({ iataCode, city, name, country }) => ({ iataCode, city, name, country }));
  }

  @Post('inquiries')
  @SkipAutoAudit() // the service writes its own entries
  @RateLimit({ scope: 'public-inquiry', limit: 20, windowSeconds: 600 })
  @ApiOperation({ summary: 'Send an inquiry without an account; the answer holds the code of the private link, shown only once' })
  create(@Body() dto: PublicInquiryDto, @Req() req: Request) {
    return this.service.create(dto, req.ip ?? null);
  }

  /** POST, not GET: the code must not end up in server logs or browser history. */
  @Post('inquiries/track')
  @SkipAutoAudit()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ scope: 'public-track', limit: 60, windowSeconds: 300 })
  @ApiOperation({ summary: 'Progress and sent options of one inquiry, by the code of its private link' })
  track(@Body() dto: TrackInquiryDto) {
    return this.service.track(dto.token);
  }
}

@Module({ imports: [AirportsModule], controllers: [PublicInquiriesController], providers: [PublicInquiriesService, ReferenceService] })
export class PublicInquiriesModule {}
