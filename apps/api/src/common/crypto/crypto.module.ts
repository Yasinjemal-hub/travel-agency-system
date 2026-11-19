import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportCryptoService } from './passport-crypto.service';

/** Built from the environment at startup: a missing or malformed key stops the application. */
@Global()
@Module({
  providers: [{ provide: PassportCryptoService, inject: [ConfigService], useFactory: (c: ConfigService) => new PassportCryptoService(c) }],
  exports: [PassportCryptoService],
})
export class CryptoModule {}
