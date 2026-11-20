import { Global, Module } from '@nestjs/common';
import { IntegrationsConfig } from './integrations.config';
import { ProviderRegistry } from './provider-registry';
import { StaffTelegramLinkService } from './staff-telegram-link.service';

/** Shared integration plumbing: validated config and the provider registry. Imports nothing, so no cycle is possible. */
@Global()
@Module({ providers: [IntegrationsConfig, ProviderRegistry, StaffTelegramLinkService], exports: [IntegrationsConfig, ProviderRegistry, StaffTelegramLinkService] })
export class IntegrationsCommonModule {}
