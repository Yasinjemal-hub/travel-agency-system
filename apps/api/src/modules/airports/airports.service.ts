import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AirportListQueryDto, AirportSearchQueryDto, CreateAirportDto, UpdateAirportDto } from './dto/airport.dto';
import { cleanCode, escapeLike, normalizeSearchTerm } from './airport-rules';

@Injectable()
export class AirportsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateAirportDto) {
    return this.guardUnique(() =>
      this.prisma.airport.create({
        data: {
          name: dto.name,
          iataCode: dto.iataCode,
          icaoCode: dto.icaoCode ?? null,
          city: dto.city,
          country: dto.country,
          countryCode: dto.countryCode ?? null,
          timezone: dto.timezone ?? null,
          isActive: dto.isActive ?? true,
        },
      }),
    );
  }

  async update(id: string, dto: UpdateAirportDto) {
    if (dto.iataCode === null) throw new BadRequestException({ code: 'IATA_REQUIRED', message: 'iataCode cannot be removed' });
    const data: Record<string, unknown> = {};
    for (const k of ['name', 'iataCode', 'icaoCode', 'city', 'country', 'countryCode', 'timezone'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    if (!Object.keys(data).length) throw new BadRequestException({ code: 'NO_CHANGES', message: 'Nothing to update' });
    await this.get(id, true);
    return this.guardUnique(() => this.prisma.airport.update({ where: { id }, data }));
  }

  async setStatus(id: string, isActive: boolean) {
    await this.get(id, true);
    return this.prisma.airport.update({ where: { id }, data: { isActive } });
  }

  /** Inactive airports are invisible (404) to callers who cannot manage airports. */
  async get(id: string, canSeeInactive: boolean) {
    const a = await this.prisma.airport.findUnique({ where: { id } });
    if (!a || (!a.isActive && !canSeeInactive)) {
      throw new NotFoundException({ code: 'AIRPORT_NOT_FOUND', message: 'Airport not found' });
    }
    return a;
  }

  /** Paginated listing. Non-admins only ever see active airports. */
  async list(q: AirportListQueryDto, canSeeInactive: boolean) {
    const and: Prisma.AirportWhereInput[] = [];
    if (!canSeeInactive) and.push({ isActive: true });
    else if (q.isActive !== undefined) and.push({ isActive: q.isActive });
    const term = normalizeSearchTerm(q.q);
    if (term) and.push(this.freeText(term));
    const city = normalizeSearchTerm(q.city);
    if (city) and.push({ city: { contains: escapeLike(city), mode: 'insensitive' } });
    const country = normalizeSearchTerm(q.country);
    if (country) and.push({ country: { contains: escapeLike(country), mode: 'insensitive' } });
    if (q.countryCode) and.push({ countryCode: q.countryCode });
    const where: Prisma.AirportWhereInput = { AND: and };

    const [total, data] = await this.prisma.$transaction([
      this.prisma.airport.count({ where }),
      this.prisma.airport.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { data, total, page: q.page, pageSize: q.pageSize };
  }

  /** Lookup search (autocomplete): best matches first — exact code, code prefix, name/city prefix, then the rest. */
  async search(q: AirportSearchQueryDto, canSeeInactive: boolean) {
    const and: Prisma.AirportWhereInput[] = [];
    if (!(canSeeInactive && q.includeInactive)) and.push({ isActive: true });
    const free = normalizeSearchTerm(q.q);
    const iata = normalizeSearchTerm(q.iata);
    const name = normalizeSearchTerm(q.name);
    const city = normalizeSearchTerm(q.city);
    const country = normalizeSearchTerm(q.country);
    if (!free && !iata && !name && !city && !country) {
      throw new BadRequestException({ code: 'SEARCH_TERM_REQUIRED', message: 'Provide q, iata, name, city or country' });
    }
    if (free) and.push(this.freeText(free));
    if (iata) and.push({ iataCode: cleanCode(iata) as string });
    if (name) and.push({ name: { contains: escapeLike(name), mode: 'insensitive' } });
    if (city) and.push({ city: { contains: escapeLike(city), mode: 'insensitive' } });
    if (country) and.push({ country: { contains: escapeLike(country), mode: 'insensitive' } });

    const rows = await this.prisma.airport.findMany({ where: { AND: and }, orderBy: [{ name: 'asc' }], take: 200 });
    const needle = (free ?? iata ?? name ?? '').toLowerCase();
    const rank = (a: (typeof rows)[number]) => {
      if (!needle) return 3;
      if (a.iataCode.toLowerCase() === needle || a.icaoCode?.toLowerCase() === needle) return 0;
      if (a.iataCode.toLowerCase().startsWith(needle)) return 1;
      if (a.name.toLowerCase().startsWith(needle) || a.city.toLowerCase().startsWith(needle)) return 2;
      return 3;
    };
    return rows.sort((a, b) => rank(a) - rank(b)).slice(0, q.limit);
  }

  /** Prisma does not escape LIKE wildcards in contains/startsWith, so every user term goes through escapeLike. */
  private freeText(term: string): Prisma.AirportWhereInput {
    const code = escapeLike(term.toUpperCase());
    const like = escapeLike(term);
    return {
      OR: [
        { iataCode: { startsWith: code } },
        { icaoCode: { startsWith: code } },
        { name: { contains: like, mode: 'insensitive' } },
        { city: { contains: like, mode: 'insensitive' } },
        { country: { contains: like, mode: 'insensitive' } },
      ],
    };
  }

  private async guardUnique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e: any) {
      if (e?.code === 'P2002') {
        const target = String(Array.isArray(e.meta?.target) ? e.meta.target.join(',') : (e.meta?.target ?? ''));
        const label = target.includes('icao') ? 'ICAO' : 'IATA';
        throw new ConflictException({ code: `DUPLICATE_${label}_CODE`, message: `An airport with this ${label} code already exists` });
      }
      throw e;
    }
  }
}
