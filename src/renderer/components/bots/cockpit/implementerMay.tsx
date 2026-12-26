import { botAgentOf } from '../../../../shared/bots';

/** What building adds to what the Implementer may do: what the person says yes to, in the card and on the page alike. */
export const BUILD_MAY = [
  'Run any command on this computer, without asking, in the folder of its task. It has a full terminal there: it runs the tests, and whatever else it needs',
  'Reach what you can reach from this computer, such as an API or the development environment, when a way of working or the work needs it. It is told to change nothing in production',
  'Use the MCP servers of your own sessions, without asking, also those that can change something or send a message',
  'Make a task here, with its own branch and folder, and run the project’s setup commands in it',
  'Start the item and assign it to you, when nobody has it',
  'Comment on the item when it is stuck',
  'Read the errors of the running app in Azure, only in the environments you switched on, on its Overview',
  'Push its branch and make a pull request in your name, when you press the button or let it do that for a kind of work',
];

export const BUILD_NEVER = [
  'Merges, or pushes to the main branch',
  'Pushes or opens a pull request by itself, unless you switched that on, on its Overview',
  'Builds more than one item at a time',
  'Works on something a colleague has',
];

/** How far that can be trusted, as an agent with a terminal is not held by a list. */
export const NotALockedRoom = ({ model }: { model: string | null }) => (
  <>
    <p className="muted small">
      This is what it is told and what Shellie checks. It is not a locked room:
      a command can reach the rest of this computer, as yours can.
    </p>
    {model !== null && botAgentOf(model) === 'opencode' && (
      <p className="small">
        <strong>With OpenCode</strong> Shellie keeps it from opening your files
        with secrets, but a command or a script can still read one, and also the
        keys in your OpenCode provider settings.
      </p>
    )}
  </>
);
