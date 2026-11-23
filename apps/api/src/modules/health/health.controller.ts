import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators/public.decorator';
import { memorySnapshot } from '../../common/runtime/process-guard';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private prisma: PrismaService) { }

  @Get()
  @Public()
  @ApiOperation({ summary: 'Health check endpoint (LOG-01)' })
  async check() {
    let dbStatus = 'down';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbStatus = 'up';
    } catch {
      dbStatus = 'disconnected';
    }

    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      database: dbStatus,
      uptime: process.uptime(),
      // This endpoint is public: process details only outside production.
      ...(process.env.NODE_ENV !== 'production' ? { memory: memorySnapshot() } : {}),
    };
  }
}
