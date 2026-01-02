import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import OpenAI from 'openai';

@Injectable()
export class SubtitleTranslatorWorkerService {
  private readonly logger = new Logger(SubtitleTranslatorWorkerService.name);
  private readonly inputDirectory = path.join(process.cwd(), "data/input");
  private readonly outputDirectory = path.join(process.cwd(), "data/output");

  private filesToBeTranslated: string[] = [];

  constructor(
    private readonly configService: ConfigService
  ) { }

  async onModuleInit() {
    this.logger.log("SubtitleTranslatorWorkerService initialized");

    // Ensure input directory exists
    if (!existsSync(this.inputDirectory)) {
      mkdirSync(this.inputDirectory, { recursive: true });
      this.logger.log(`Created input directory: ${this.inputDirectory}`);
    }

    // Ensure output directory exists
    if (!existsSync(this.outputDirectory)) {
      mkdirSync(this.outputDirectory, { recursive: true });
      this.logger.log(`Created output directory: ${this.outputDirectory}`);
    }

    const files = readdirSync(this.inputDirectory);

    this.filesToBeTranslated = files.filter(file => file.endsWith(".srt"));

    this.logger.log(`Found ${this.filesToBeTranslated.length} file(s) to translate`);

    if (this.filesToBeTranslated.length === 0) {
      this.logger.log("No files to translate");
      this.logger.log("Worker finished");
      return;
    }

    this.runTranslation();
  }

  async runTranslation() {
    try {
      const fileToBeTranslated = this.filesToBeTranslated.shift();

      if (!fileToBeTranslated) {
        this.logger.log("No more files to translate");
        this.logger.log("Worker finished");
        return;
      }

      this.logger.log(`Translating file: ${fileToBeTranslated}`);

      await this.translateSubtitle(fileToBeTranslated);

      this.logger.log(`Successfully translated: ${fileToBeTranslated}`);
    } catch (error) {
      this.logger.error(`Error translating file: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error.stack : undefined);
    } finally {
      if (this.filesToBeTranslated.length > 0) {
        this.runTranslation();
      } else {
        this.logger.log("No more files to translate");
        this.logger.log("Worker finished");
      }
    }
  }

  async translateSubtitle(filename: string) {
    const filePath = path.join(this.inputDirectory, filename);
    const outputPath = path.join(this.outputDirectory, filename);

    try {
      // Read file content as text
      this.logger.log(`Reading file: ${filename}`);
      const fileContent = readFileSync(filePath, 'utf-8');

      if (!fileContent || fileContent.trim().length === 0) {
        throw new Error(`File ${filename} is empty`);
      }

      // Initialize OpenAI client
      const client = new OpenAI({
        baseURL: this.configService.get<string>("OPENAI_BASE_URL") || undefined,
        apiKey: this.configService.get<string>("OPENAI_API_KEY"),
      });

      const instructionMessage = `You are a subtitle translator. You will be given a subtitle file and you will need to translate it to the ${this.configService.get<string>("LANGUAGE")} language.
STRICT RULES:
- Give the output in the same format text as the input file
- Just translate the text, don't add any other text or comments
- Never change the format of the text

STRICT OUTPUT RULES:
- Output MUST be VALID JSON
- Output MUST contain ONLY this structure:
{
  "content": "string"
}

TASK:
1. Translate subtitle text to ${this.configService.get<string>("LANGUAGE")}
2. Keep subtitle format EXACTLY the same
3. Return ONLY the JSON response
4. Use natural language in ${this.configService.get<string>("LANGUAGE")}`;

      const promptMessage = `Please translate the following subtitle to ${this.configService.get<string>("LANGUAGE")}:

Subtitle content:
${fileContent}`;

      // Call OpenAI Chat Completions API
      this.logger.log(`Calling OpenAI API for file: ${filename}`);
      const response = await client.chat.completions.create({
        model: this.configService.get<string>("OPENAI_MODEL") || 'openai/gpt-5-mini',
        messages: [
          {
            role: 'system',
            content: instructionMessage,
          },
          {
            role: 'user',
            content: promptMessage,
          },
        ],
        response_format: { type: 'json_object' },
      });

      // Parse JSON response
      const responseContent = response.choices[0]?.message?.content;
      if (!responseContent) {
        throw new Error('No response content from OpenAI API');
      }

      this.logger.log(`Received response for file: ${filename}`);
      const parsedResponse = JSON.parse(responseContent);

      if (!parsedResponse.content || typeof parsedResponse.content !== 'string') {
        throw new Error('Invalid response format: missing or invalid content field');
      }

      // Write translated content to output file
      this.logger.log(`Writing translated content to: ${outputPath}`);
      writeFileSync(outputPath, parsedResponse.content, 'utf-8');

      this.logger.log(`Successfully saved translated file: ${filename}`);

    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        this.logger.error(`OpenAI API Error for file ${filename}:`, {
          status: error.status,
          message: error.message,
          requestId: error.requestID,
        });
      } else if (error instanceof SyntaxError) {
        this.logger.error(`JSON Parse Error for file ${filename}:`, error.message);
      } else {
        this.logger.error(`Error translating file ${filename}:`, error instanceof Error ? error.message : String(error));
      }
      throw error; // Re-throw to be handled by runTranslation
    }
  }
}