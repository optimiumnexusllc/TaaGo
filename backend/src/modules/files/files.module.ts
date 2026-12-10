import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Driver } from '../../database/entities';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Driver])],
  controllers: [FilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
