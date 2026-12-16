import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { TemplatesService } from './templates.service';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  PreviewTemplateDto,
} from './dto/template.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Templates')
@Controller('templates')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Get('placeholders/by-type')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'Placeholders available per message type (TPL-02)' })
  getPlaceholdersByType() {
    return this.templatesService.getPlaceholdersByType();
  }

  @Get('placeholders')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'List allowed placeholders per template (TPL-02)' })
  getPlaceholders() {
    return this.templatesService.getAllowedPlaceholders();
  }

  @Get()
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'List all message templates (TPL-01)' })
  findAll() {
    return this.templatesService.findAll();
  }

  @Post()
  @RequirePermission('TEMPLATES_SETTINGS', 'CREATE')
  @ApiOperation({ summary: 'Create a new template with placeholder validation (TPL-01, TPL-02)' })
  create(
    @Body() dto: CreateTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.templatesService.create(dto, userId);
  }

  @Get(':id')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'Get template details by ID' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.templatesService.findOne(id);
  }

  @Patch(':id')
  @RequirePermission('TEMPLATES_SETTINGS', 'UPDATE')
  @ApiOperation({ summary: 'Update a message template (TPL-01, TPL-04)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.templatesService.update(id, dto, userId);
  }

  @Delete(':id')
  @RequirePermission('TEMPLATES_SETTINGS', 'DELETE')
  @ApiOperation({ summary: 'Delete a template (TPL-01)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.templatesService.remove(id, userId);
  }

  @Post('preview')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'Preview of a template that is not saved yet (TPL-03)' })
  previewDraft(@Body() dto: PreviewTemplateDto) {
    return this.templatesService.previewDraft(dto);
  }

  @Post(':id/preview')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'Live preview of rendered template with sample record (TPL-03)' })
  preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PreviewTemplateDto,
  ) {
    return this.templatesService.preview(id, dto);
  }
}

