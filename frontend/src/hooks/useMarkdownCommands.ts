import { cloneElement, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { getCommands, getExtraCommands, type ICommand } from '@uiw/react-md-editor';

function translateCommand(command: ICommand, t: TFunction): ICommand {
  if (!command.buttonProps || !command.name) return command;
  const heading = /^heading([1-6])$/.exec(command.name);
  const title = heading
    ? t('markdown.command.heading', { level: heading[1] })
    : t(`markdown.command.${command.name}`, { defaultValue: command.buttonProps.title });
  const localized = {
    ...command,
    buttonProps: { ...command.buttonProps, title, 'aria-label': title },
    icon: heading && command.icon ? cloneElement(command.icon, undefined, title) : command.icon,
  };
  if ('children' in localized && Array.isArray(localized.children)) {
    return {
      ...localized,
      children: localized.children.map((child) => translateCommand(child, t)),
    };
  }
  return localized;
}

export function useMarkdownCommands() {
  const { t } = useTranslation();
  const commands = useMemo(() => getCommands().map((command) => translateCommand(command, t)), [t]);
  const extraCommands = useMemo(
    () => getExtraCommands().map((command) => translateCommand(command, t)),
    [t],
  );
  return { commands, extraCommands };
}
