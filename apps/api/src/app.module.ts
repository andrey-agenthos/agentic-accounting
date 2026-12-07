import { Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './env';
import { CustomersModule } from './customers/customers.module';
import { PlatformModule } from './platform/platform.module';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return { module: AppModule, imports: [PlatformModule.forRoot(env), CustomersModule] };
  }
}
