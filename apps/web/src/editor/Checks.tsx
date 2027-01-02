import type { Problem } from '@darsh/engine';

/** The open points of the map design rules. Choosing one shows where it is. */
export function Checks(p: { problems: Problem[]; show: (problem: Problem) => void; close: () => void }) {
  const list = (level: Problem['level'], title: string) => {
    const found = p.problems.filter((x) => x.level === level);
    return (
      found.length > 0 && (
        <>
          <h3>
            {title} <small>{found.length}</small>
          </h3>
          <ul className={`checks ${level}`} aria-label={title}>
            {found.map((x) => (
              <li key={x.id}>
                {x.layer || x.names ? <button onClick={() => p.show(x)}>{x.text}</button> : <span>{x.text}</span>}
              </li>
            ))}
          </ul>
        </>
      )
    );
  };
  return (
    <section className="shelf-panel" aria-label="Checks">
      <div className="head tight">
        <h2 className="grow">Checks</h2>
        <button onClick={p.close}>Close</button>
      </div>
      {!p.problems.length && <p>Everything follows the map design rules.</p>}
      {list('stop', 'To solve before publishing')}
      {list('advice', 'Worth a look')}
    </section>
  );
}
