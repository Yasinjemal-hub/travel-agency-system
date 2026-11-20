import { Global, Module } from '@nestjs/common';
import { IntegrationsConfig } from './integrations.config';
import { ProviderRegistry } from './provider-registry';

/** Shared integration plumbing: validated config and the provider registry. Imports nothing, so no cycle is possible. */
@Global()
@Module({ providers: [IntegrationsConfig, ProviderRegistry], exports: [IntegrationsConfig, ProviderRegistry] })
export class IntegrationsCommonModule {}
