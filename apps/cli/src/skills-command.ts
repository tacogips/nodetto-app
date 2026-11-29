// `nodetto-cli skills` command: list skills and display skill prompts.
import { type CommandResult, EXIT_ERROR, EXIT_OK, fail } from "./commands.ts";
import { helpFor } from "./help.ts";
import {
  getMcpSkill,
  getMcpSkillBody,
  listMcpSkills,
  readMcpSkillResource,
  SKILL_URI_PREFIX,
} from "./mcp-skills.ts";

function formatSkillListText(): string {
  const { skills } = listMcpSkills();
  const lines = skills.map(
    (skill) => `${skill.name}\t${skill.uri}\t${skill.description}`,
  );
  return `${lines.join("\n")}\n`;
}

function formatPromptBundle(
  names: readonly string[],
  bodyOnly: boolean,
): CommandResult {
  const { skills } = listMcpSkills();
  const selected = names.length
    ? names.map((name) => {
        const entry = getMcpSkill(name);
        if (!entry) return null;
        return entry;
      })
    : skills;
  const missingIndex = selected.findIndex((entry) => entry === null);
  if (missingIndex !== -1) {
    return fail(`Unknown skill: ${names[missingIndex]}`);
  }
  const sections: string[] = [];
  for (const skill of selected) {
    if (!skill) continue;
    const text = bodyOnly
      ? (getMcpSkillBody(skill.name) ?? "")
      : (readMcpSkillResource(skill.uri)?.text ?? "");
    sections.push(text.trimEnd());
  }
  return {
    exitCode: EXIT_OK,
    stdout: `${sections.join("\n\n---\n\n")}\n`,
    stderr: "",
  };
}

export function skillsCommand(args: readonly string[]): CommandResult {
  if (args.includes("--help") || args.includes("-h")) {
    return {
      exitCode: EXIT_OK,
      stdout: `${helpFor("skills")}\n`,
      stderr: "",
    };
  }

  let format: "text" | "json" = "text";
  let filePath: string | undefined;
  let bodyOnly = false;
  let all = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg) continue;
    if (arg === "--json") {
      format = "json";
    } else if (arg === "--format") {
      const value = args[++i];
      if (value !== "text" && value !== "json") {
        return fail(`Unsupported --format value: ${value ?? "(missing)"}`);
      }
      format = value;
    } else if (arg.startsWith("--format=")) {
      const value = arg.slice("--format=".length);
      if (value !== "text" && value !== "json") {
        return fail(`Unsupported --format value: ${value}`);
      }
      format = value;
    } else if (arg === "--file") {
      const value = args[++i];
      if (!value) return fail("Missing value for --file");
      filePath = value;
    } else if (arg.startsWith("--file=")) {
      filePath = arg.slice("--file=".length);
    } else if (arg === "--body") {
      bodyOnly = true;
    } else if (arg === "--all") {
      all = true;
    } else if (arg.startsWith("-")) {
      return fail(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  const subcommand = positional[0];
  if (!subcommand || subcommand === "list") {
    if (all) return formatPromptBundle([], bodyOnly);
    if (format === "json") {
      return {
        exitCode: EXIT_OK,
        stdout: `${JSON.stringify(listMcpSkills(), null, 2)}\n`,
        stderr: "",
      };
    }
    return {
      exitCode: EXIT_OK,
      stdout: formatSkillListText(),
      stderr: "",
    };
  }

  if (subcommand === "prompt") {
    const names = positional.slice(1);
    if (format === "json") {
      const entries = names.length
        ? names.map((name) => getMcpSkill(name))
        : listMcpSkills().skills;
      const missingIndex = entries.findIndex((entry) => entry === undefined);
      if (missingIndex !== -1) {
        return fail(`Unknown skill: ${names[missingIndex]}`);
      }
      const prompts = entries.map((skill) => {
        if (!skill) return null;
        return {
          name: skill.name,
          uri: skill.uri,
          description: skill.description,
          prompt: bodyOnly
            ? (getMcpSkillBody(skill.name) ?? "")
            : (readMcpSkillResource(skill.uri)?.text ?? ""),
        };
      });
      return {
        exitCode: EXIT_OK,
        stdout: `${JSON.stringify({ prompts }, null, 2)}\n`,
        stderr: "",
      };
    }
    return formatPromptBundle(all ? [] : names, bodyOnly);
  }

  const target = subcommand === "show" ? positional[1] : subcommand;
  if (!target) {
    return fail("Usage: nodetto-cli skills show <name> [--file <path>]");
  }
  const skill = getMcpSkill(target);
  if (!skill) {
    return {
      exitCode: EXIT_ERROR,
      stdout: "",
      stderr: `nodetto-cli: Unknown skill: ${target}\n`,
    };
  }

  const targetUri = filePath
    ? `${SKILL_URI_PREFIX}${skill.name}/${filePath.replace(/^\/+/, "")}`
    : skill.uri;
  const content = readMcpSkillResource(targetUri);
  if (!content) {
    return fail(`Unknown skill file: ${targetUri}`);
  }

  if (format === "json") {
    return {
      exitCode: EXIT_OK,
      stdout: `${JSON.stringify(
        {
          ...skill,
          file: targetUri,
          text:
            bodyOnly && targetUri === skill.uri
              ? (getMcpSkillBody(skill.name) ?? content.text)
              : content.text,
        },
        null,
        2,
      )}\n`,
      stderr: "",
    };
  }

  const outputText =
    bodyOnly && targetUri === skill.uri
      ? `${getMcpSkillBody(skill.name) ?? content.text}\n`
      : content.text.endsWith("\n")
        ? content.text
        : `${content.text}\n`;

  return {
    exitCode: EXIT_OK,
    stdout: outputText,
    stderr: "",
  };
}
