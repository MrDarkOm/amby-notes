//! Static shell completion generators driven by `help::COMMANDS` and `help::FLAGS`.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use crate::help::{self, Arity, CommandSpec, Flag, FlagSpec, COMMANDS, FLAGS, GLOBAL_FLAGS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(clippy::enum_variant_names)]
pub enum Shell {
    PowerShell,
    Zsh,
    Bash,
    Fish,
}

impl Shell {
    pub fn parse(name: &str) -> Option<Self> {
        match name.to_ascii_lowercase().as_str() {
            "powershell" | "pwsh" => Some(Self::PowerShell),
            "zsh" => Some(Self::Zsh),
            "bash" => Some(Self::Bash),
            "fish" => Some(Self::Fish),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::PowerShell => "powershell",
            Self::Zsh => "zsh",
            Self::Bash => "bash",
            Self::Fish => "fish",
        }
    }
}

pub const SHELLS: &[&str] = &["powershell", "zsh", "bash", "fish"];

pub fn generate(shell: Shell) -> String {
    match shell {
        Shell::PowerShell => powershell(),
        Shell::Zsh => zsh(),
        Shell::Bash => bash(),
        Shell::Fish => fish(),
    }
}

fn flag_values(flag: Flag) -> &'static [&'static str] {
    match flag {
        Flag::Lang => &["en", "ru"],
        Flag::Kind => &["empty", "task-board"],
        Flag::Layout => &["table", "board", "list", "gallery", "chart"],
        _ => &[],
    }
}

fn flags_for(command: Option<&CommandSpec>) -> Vec<&'static FlagSpec> {
    FLAGS
        .iter()
        .filter(|flag| help::allows(command, flag.id))
        .collect()
}

fn value_flags() -> Vec<&'static FlagSpec> {
    FLAGS
        .iter()
        .filter(|flag| matches!(flag.arity, Arity::Once | Arity::Last | Arity::Many))
        .collect()
}

fn escape_ps_single(text: &str) -> String {
    text.replace('\'', "''")
}

fn escape_zsh_desc(text: &str) -> String {
    text.replace('\'', "'\\''").replace(':', "\\:")
}

fn escape_fish_single(text: &str) -> String {
    text.replace('\\', "\\\\").replace('\'', "\\'")
}

fn command_groups() -> BTreeMap<&'static str, Vec<&'static CommandSpec>> {
    let mut groups: BTreeMap<&'static str, Vec<&'static CommandSpec>> = BTreeMap::new();
    let top: Vec<_> = help::children("").collect();
    groups.insert("", top);
    for command in COMMANDS {
        let kids: Vec<_> = help::children(command.path).collect();
        if !kids.is_empty() {
            groups.insert(command.path, kids);
        }
    }
    groups
}

fn powershell() -> String {
    let mut out = String::from(
        "# Amby CLI completions for PowerShell 5.1 and PowerShell 7+\n\
         # Load in your profile: amby completions powershell | Out-String | Invoke-Expression\n\
         Register-ArgumentCompleter -Native -CommandName 'amby', 'amby.exe' -ScriptBlock {\n\
         \tparam($wordToComplete, $commandAst, $cursorPosition)\n\
         \t$valueFlags = @(\n",
    );
    let vflags: Vec<String> = value_flags()
        .into_iter()
        .map(|f| format!("'{}'", f.name))
        .collect();
    let _ = writeln!(out, "\t\t{}", vflags.join(", "));
    out.push_str("\t)\n\t$subcommands = @{\n");

    for (parent, kids) in command_groups() {
        let _ = writeln!(out, "\t\t'{}' = @(", escape_ps_single(parent));
        for child in kids {
            let token = child.path.rsplit(' ').next().unwrap_or(child.path);
            let _ = writeln!(
                out,
                "\t\t\t@{{ Name = '{}'; Desc = '{}' }}",
                escape_ps_single(token),
                escape_ps_single(child.summary(false))
            );
        }
        out.push_str("\t\t)\n");
    }
    // `help` completes top-level commands; `completions` completes shell names.
    out.push_str("\t\t'completions' = @(\n");
    for shell in SHELLS {
        let _ = writeln!(
            out,
            "\t\t\t@{{ Name = '{shell}'; Desc = 'Generate {shell} completion script' }}"
        );
    }
    out.push_str("\t\t)\n\t}\n\t$flagsByCommand = @{\n");

    let write_flag_entries = |out: &mut String, key: &str, specs: &[&FlagSpec]| {
        let _ = writeln!(out, "\t\t'{}' = @(", escape_ps_single(key));
        for spec in specs {
            let _ = writeln!(
                out,
                "\t\t\t@{{ Name = '{}'; Desc = '{}' }}",
                escape_ps_single(spec.name),
                escape_ps_single(spec.summary(false))
            );
            if let Some(alias) = spec.alias {
                let _ = writeln!(
                    out,
                    "\t\t\t@{{ Name = '{}'; Desc = '{}' }}",
                    escape_ps_single(alias),
                    escape_ps_single(spec.summary(false))
                );
            }
        }
        out.push_str("\t\t)\n");
    };
    let globals = flags_for(None);
    write_flag_entries(&mut out, "", &globals);
    for command in COMMANDS {
        let specs = flags_for(Some(command));
        write_flag_entries(&mut out, command.path, &specs);
    }
    out.push_str("\t}\n\t$flagValues = @{\n");
    for spec in FLAGS {
        let vals = flag_values(spec.id);
        if !vals.is_empty() {
            let list: Vec<String> = vals.iter().map(|v| format!("'{v}'")).collect();
            let _ = writeln!(out, "\t\t'{}' = @({})", spec.name, list.join(", "));
        }
    }
    out.push_str(
        "\t}\n\
         \t$elements = @($commandAst.CommandElements)\n\
         \t$tokens = New-Object System.Collections.Generic.List[string]\n\
         \tfor ($i = 1; $i -lt $elements.Count; $i++) {\n\
         \t\t$el = $elements[$i]\n\
         \t\tif ($el.Extent.StartOffset -ge $cursorPosition) { break }\n\
         \t\tif ($el.Extent.EndOffset -eq $cursorPosition -and -not [string]::IsNullOrEmpty($wordToComplete)) { break }\n\
         \t\t$tokens.Add($el.Extent.Text)\n\
         \t}\n\
         \t$prev = if ($tokens.Count -gt 0) { $tokens[$tokens.Count - 1] } else { '' }\n\
         \tif ($flagValues.ContainsKey($prev) -and -not $wordToComplete.StartsWith('-')) {\n\
         \t\tforeach ($v in $flagValues[$prev]) {\n\
         \t\t\tif ($v -like \"$wordToComplete*\") {\n\
         \t\t\t\t[System.Management.Automation.CompletionResult]::new($v, $v, 'ParameterValue', $v)\n\
         \t\t\t}\n\
         \t\t}\n\
         \t\treturn\n\
         \t}\n\
         \t$positionals = New-Object System.Collections.Generic.List[string]\n\
         \t$skipNext = $false\n\
         \tforeach ($tok in $tokens) {\n\
         \t\tif ($skipNext) { $skipNext = $false; continue }\n\
         \t\tif ($tok -eq '--') { break }\n\
         \t\tif ($tok.StartsWith('-')) {\n\
         \t\t\tif ($valueFlags -contains $tok) { $skipNext = $true }\n\
         \t\t\tcontinue\n\
         \t\t}\n\
         \t\t$positionals.Add($tok)\n\
         \t}\n\
         \t$cmdPath = ''\n\
         \tfor ($len = $positionals.Count; $len -ge 1; $len--) {\n\
         \t\t$candidate = ($positionals.GetRange(0, $len)) -join ' '\n\
         \t\tif ($flagsByCommand.ContainsKey($candidate) -or $subcommands.ContainsKey($candidate)) {\n\
         \t\t\t$cmdPath = $candidate\n\
         \t\t\tbreak\n\
         \t\t}\n\
         \t}\n\
         \tif ($wordToComplete.StartsWith('-')) {\n\
         \t\t$list = if ($flagsByCommand.ContainsKey($cmdPath)) { $flagsByCommand[$cmdPath] } else { $flagsByCommand[''] }\n\
         \t\tforeach ($item in $list) {\n\
         \t\t\tif ($item.Name -like \"$wordToComplete*\") {\n\
         \t\t\t\t[System.Management.Automation.CompletionResult]::new($item.Name, $item.Name, 'ParameterName', $item.Desc)\n\
         \t\t\t}\n\
         \t\t}\n\
         \t\treturn\n\
         \t}\n\
         \t$lookup = $cmdPath\n\
         \tif ($lookup -eq 'help' -and $positionals.Count -eq 1) { $lookup = '' }\n\
         \tif ($subcommands.ContainsKey($lookup)) {\n\
         \t\tforeach ($item in $subcommands[$lookup]) {\n\
         \t\t\tif ($item.Name -like \"$wordToComplete*\") {\n\
         \t\t\t\t[System.Management.Automation.CompletionResult]::new($item.Name, $item.Name, 'ParameterValue', $item.Desc)\n\
         \t\t\t}\n\
         \t\t}\n\
         \t}\n\
         }\n",
    );
    out
}

fn bash() -> String {
    let mut out = String::from(
        "# Amby CLI completions for bash\n\
         # Load in ~/.bashrc: eval \"$(amby completions bash)\"\n\
         _amby_completions() {\n\
         \tlocal cur prev cmd i skip=0\n\
         \tcur=\"${COMP_WORDS[COMP_CWORD]}\"\n\
         \tprev=\"${COMP_WORDS[COMP_CWORD-1]}\"\n\
         \tcase \"$prev\" in\n",
    );
    for spec in FLAGS {
        let vals = flag_values(spec.id);
        if !vals.is_empty() {
            let _ = writeln!(
                out,
                "\t\t{}) COMPREPLY=( $(compgen -W \"{}\" -- \"$cur\") ); return ;;",
                spec.name,
                vals.join(" ")
            );
        }
    }
    let vflags: Vec<&str> = value_flags().into_iter().map(|f| f.name).collect();
    let _ = write!(
        out,
        "\tesac\n\
         \tlocal positionals=()\n\
         \tfor (( i=1; i<COMP_CWORD; i++ )); do\n\
         \t\tlocal w=\"${{COMP_WORDS[i]}}\"\n\
         \t\tif (( skip )); then skip=0; continue; fi\n\
         \t\tcase \"$w\" in\n\
         \t\t\t--) break ;;\n\
         \t\t\t{}) skip=1 ;;\n\
         \t\t\t-*) ;;\n\
         \t\t\t*) positionals+=(\"$w\") ;;\n\
         \t\tesac\n\
         \tdone\n\
         \tcmd=\"\"\n\
         \tlocal candidate\n\
         \tfor (( i=${{#positionals[@]}}; i>=1; i-- )); do\n\
         \t\tcandidate=\"${{positionals[*]:0:i}}\"\n\
         \t\tcase \"$candidate\" in\n",
        vflags.join("|")
    );
    let known_paths: Vec<&str> = COMMANDS.iter().map(|c| c.path).collect();
    let _ = writeln!(
        out,
        "\t\t\t{}) cmd=\"$candidate\"; break ;;",
        known_paths
            .iter()
            .map(|p| format!("\"{p}\""))
            .collect::<Vec<_>>()
            .join("|")
    );
    out.push_str(
        "\t\tesac\n\
         \tdone\n\
         \tif [[ \"$cur\" == -* ]]; then\n\
         \t\tlocal flags=\"\"\n\
         \t\tcase \"$cmd\" in\n",
    );
    for command in COMMANDS {
        let names = format_flag_words(&flags_for(Some(command)));
        let _ = writeln!(out, "\t\t\t\"{}\") flags=\"{names}\" ;;", command.path);
    }
    let global_words = format_flag_words(&flags_for(None));
    let _ = write!(
        out,
        "\t\t\t*) flags=\"{global_words}\" ;;\n\
         \t\tesac\n\
         \t\tCOMPREPLY=( $(compgen -W \"$flags\" -- \"$cur\") )\n\
         \t\treturn\n\
         \tfi\n\
         \tlocal subs=\"\"\n\
         \tcase \"$cmd\" in\n"
    );
    let groups = command_groups();
    for (parent, kids) in &groups {
        let words: Vec<&str> = kids
            .iter()
            .map(|c| c.path.rsplit(' ').next().unwrap_or(c.path))
            .collect();
        if parent.is_empty() {
            let _ = writeln!(out, "\t\t\"\"|\"help\") subs=\"{}\" ;;", words.join(" "));
        } else {
            let _ = writeln!(out, "\t\t\"{parent}\") subs=\"{}\" ;;", words.join(" "));
        }
    }
    let _ = writeln!(out, "\t\t\"completions\") subs=\"{}\" ;;", SHELLS.join(" "));
    out.push_str(
        "\tesac\n\
         \tif [[ -n \"$subs\" ]]; then\n\
         \t\tCOMPREPLY=( $(compgen -W \"$subs\" -- \"$cur\") )\n\
         \tfi\n\
         }\n\
         complete -o default -F _amby_completions amby\n",
    );
    out
}

fn format_flag_words(specs: &[&FlagSpec]) -> String {
    let mut words = Vec::new();
    for spec in specs {
        words.push(spec.name);
        if let Some(alias) = spec.alias {
            words.push(alias);
        }
    }
    words.join(" ")
}

fn zsh() -> String {
    let mut out = String::from(
        "#compdef amby\n\
         # Amby CLI completions for zsh\n\
         # Load in ~/.zshrc: eval \"$(amby completions zsh)\"\n\
         _amby() {\n\
         \tlocal -a positionals flags subs\n\
         \tlocal cur=\"${words[CURRENT]}\" prev=\"${words[CURRENT-1]}\"\n\
         \tcase \"$prev\" in\n",
    );
    for spec in FLAGS {
        let vals = flag_values(spec.id);
        if !vals.is_empty() {
            let items: Vec<String> = vals.iter().map(|v| format!("'{v}'")).collect();
            let _ = writeln!(
                out,
                "\t\t{}) _values '{}' {}; return ;;",
                spec.name,
                spec.name,
                items.join(" ")
            );
        }
    }
    let vflags: Vec<&str> = value_flags().into_iter().map(|f| f.name).collect();
    let _ = write!(
        out,
        "\tesac\n\
         \tlocal i skip=0 w\n\
         \tfor (( i=2; i<CURRENT; i++ )); do\n\
         \t\tw=\"${{words[i]}}\"\n\
         \t\tif (( skip )); then skip=0; continue; fi\n\
         \t\tcase \"$w\" in\n\
         \t\t\t--) break ;;\n\
         \t\t\t{}) skip=1 ;;\n\
         \t\t\t-*) ;;\n\
         \t\t\t*) positionals+=(\"$w\") ;;\n\
         \t\tesac\n\
         \tdone\n\
         \tlocal cmd=\"\" candidate\n\
         \tfor (( i=${{#positionals[@]}}; i>=1; i-- )); do\n\
         \t\tcandidate=\"${{(j: :)positionals[1,i]}}\"\n\
         \t\tcase \"$candidate\" in\n",
        vflags.join("|")
    );
    let known_paths: Vec<String> = COMMANDS.iter().map(|c| format!("\"{}\"", c.path)).collect();
    let _ = writeln!(
        out,
        "\t\t\t{}) cmd=\"$candidate\"; break ;;",
        known_paths.join("|")
    );
    out.push_str(
        "\t\tesac\n\
         \tdone\n\
         \tif [[ \"$cur\" == -* ]]; then\n\
         \t\tcase \"$cmd\" in\n",
    );
    let write_zsh_flags = |out: &mut String, pattern: &str, specs: &[&FlagSpec]| {
        let _ = writeln!(out, "\t\t\t{pattern})");
        out.push_str("\t\t\t\tflags=(\n");
        for spec in specs {
            let desc = escape_zsh_desc(spec.summary(false));
            let _ = writeln!(out, "\t\t\t\t\t'{}:{desc}'", spec.name);
            if let Some(alias) = spec.alias {
                let _ = writeln!(out, "\t\t\t\t\t'{alias}:{desc}'");
            }
        }
        out.push_str("\t\t\t\t)\n\t\t\t\t;;\n");
    };
    for command in COMMANDS {
        write_zsh_flags(
            &mut out,
            &format!("\"{}\"", command.path),
            &flags_for(Some(command)),
        );
    }
    write_zsh_flags(&mut out, "*", &flags_for(None));
    out.push_str(
        "\t\tesac\n\
         \t\t_describe -t options 'options' flags\n\
         \t\treturn\n\
         \tfi\n\
         \tcase \"$cmd\" in\n",
    );
    for (parent, kids) in command_groups() {
        let pat = if parent.is_empty() {
            "\"\"|\"help\"".to_owned()
        } else {
            format!("\"{parent}\"")
        };
        let _ = writeln!(out, "\t\t{pat})");
        out.push_str("\t\t\tsubs=(\n");
        for child in kids {
            let token = child.path.rsplit(' ').next().unwrap_or(child.path);
            let desc = escape_zsh_desc(child.summary(false));
            let _ = writeln!(out, "\t\t\t\t'{token}:{desc}'");
        }
        out.push_str("\t\t\t)\n\t\t\t_describe -t commands 'commands' subs\n\t\t\t;;\n");
    }
    out.push_str("\t\t\"completions\")\n\t\t\tsubs=(\n");
    for shell in SHELLS {
        let _ = writeln!(out, "\t\t\t\t'{shell}:Generate {shell} completion script'");
    }
    out.push_str(
        "\t\t\t)\n\t\t\t_describe -t shells 'shells' subs\n\t\t\t;;\n\
         \t\t*) _files ;;\n\
         \tesac\n\
         }\n\
         compdef _amby amby\n",
    );
    out
}

fn fish() -> String {
    let mut out = String::from(
        "# Amby CLI completions for fish\n\
         # Save to ~/.config/fish/completions/amby.fish: amby completions fish > ~/.config/fish/completions/amby.fish\n\
         function __amby_cmd_path\n\
         \tset -l tokens (commandline -opc)\n\
         \tset -l pos\n\
         \tset -l skip 0\n\
         \tfor tok in $tokens[2..-1]\n\
         \t\tif test $skip -eq 1\n\
         \t\t\tset skip 0\n\
         \t\t\tcontinue\n\
         \t\tend\n\
         \t\tswitch $tok\n\
         \t\t\tcase '--'\n\
         \t\t\t\tbreak\n",
    );
    let vflags: Vec<String> = value_flags()
        .into_iter()
        .map(|f| format!("'{}'", f.name))
        .collect();
    let _ = writeln!(out, "\t\t\tcase {}", vflags.join(" "));
    out.push_str(
        "\t\t\t\tset skip 1\n\
         \t\t\tcase '-*'\n\
         \t\t\t\tcontinue\n\
         \t\t\tcase '*'\n\
         \t\t\t\tset -a pos $tok\n\
         \t\tend\n\
         \tend\n\
         \tstring join ' ' -- $pos\n\
         end\n\n\
         function __amby_is_cmd\n\
         \ttest (__amby_cmd_path) = \"$argv[1]\"\n\
         end\n\n\
         function __amby_has_prefix\n\
         \tset -l p (__amby_cmd_path)\n\
         \ttest \"$p\" = \"$argv[1]\" -o (string match -q \"$argv[1] *\" -- \"$p\"; echo $status) -eq 0\n\
         end\n\n",
    );
    // Global flags available everywhere.
    for spec in FLAGS.iter().filter(|f| GLOBAL_FLAGS.contains(&f.id)) {
        write_fish_flag(&mut out, None, spec);
    }
    out.push('\n');
    // Subcommands per group.
    for (parent, kids) in command_groups() {
        for child in kids {
            let token = child.path.rsplit(' ').next().unwrap_or(child.path);
            let cond = if parent.is_empty() {
                "__amby_is_cmd ''".to_owned()
            } else {
                format!("__amby_is_cmd '{parent}'")
            };
            let _ = writeln!(
                out,
                "complete -c amby -f -n \"{cond}\" -a '{token}' -d '{}'",
                escape_fish_single(child.summary(false))
            );
        }
    }
    for shell in SHELLS {
        let _ = writeln!(
            out,
            "complete -c amby -f -n \"__amby_is_cmd 'completions'\" -a '{shell}' -d 'Generate {shell} completion script'"
        );
    }
    out.push('\n');
    // Per-command flags.
    for command in COMMANDS {
        for flag_id in command.flags {
            if let Some(spec) = FLAGS.iter().find(|f| f.id == *flag_id) {
                write_fish_flag(&mut out, Some(command.path), spec);
            }
        }
    }
    out
}

fn write_fish_flag(out: &mut String, command: Option<&str>, spec: &FlagSpec) {
    let long = spec.name.trim_start_matches('-');
    let short = spec
        .alias
        .map(|a| format!(" -s {}", a.trim_start_matches('-')))
        .unwrap_or_default();
    let cond = command
        .map(|path| format!(" -n \"__amby_has_prefix '{path}'\""))
        .unwrap_or_default();
    let vals = flag_values(spec.id);
    let args = if !vals.is_empty() {
        format!(" -x -a '{}'", vals.join(" "))
    } else if matches!(spec.arity, Arity::Once | Arity::Last | Arity::Many) {
        " -r".to_owned()
    } else {
        String::new()
    };
    let _ = writeln!(
        out,
        "complete -c amby{cond}{short} -l {long}{args} -d '{}'",
        escape_fish_single(spec.summary(false))
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_scripts_cover_all_commands_and_flags_from_metadata() {
        for shell in [Shell::PowerShell, Shell::Bash, Shell::Zsh, Shell::Fish] {
            let script = generate(shell);
            assert!(!script.is_empty());
            for command in COMMANDS {
                let leaf = command.path.rsplit(' ').next().unwrap_or(command.path);
                assert!(
                    script.contains(leaf),
                    "{} completion missing command '{leaf}'",
                    shell.name()
                );
            }
            for flag in FLAGS {
                let name = if shell == Shell::Fish {
                    flag.name.trim_start_matches('-')
                } else {
                    flag.name
                };
                assert!(
                    script.contains(name),
                    "{} completion missing flag '{}'",
                    shell.name(),
                    flag.name
                );
            }
        }
    }
}
