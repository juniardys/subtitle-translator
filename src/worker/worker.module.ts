import { Module } from "@nestjs/common";
import { SubtitleTranslatorWorkerService } from "./service/subtitle-translator-worker.service";

@Module({
  providers: [SubtitleTranslatorWorkerService],
})
export class WorkerModule { }