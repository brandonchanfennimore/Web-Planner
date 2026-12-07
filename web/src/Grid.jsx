// Drag to rearrange (grip only; space + arrows by keyboard), and the full-screen pane that can swap sides.
// Order and side are saved in localStorage.
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useDraggable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export const IDS = ['digest', 'habits', 'spending', 'usg', 'coursework'];

// Saved order, repaired: unknown ids dropped, missing ones appended (e.g. a module added later)
export function loadOrder() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('order')) ?? []; } catch { /* bad JSON: default order */ }
  const known = [...new Set(Array.isArray(saved) ? saved : [])].filter((id) => IDS.includes(id));
  return [...known, ...IDS.filter((id) => !known.includes(id))];
}

const useGripSensors = () => useSensors(
  useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), // a click on the grip isn't a drag
  useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
);

// order: all ids. hidden: the id open full screen (not shown in the grid). render(id, gripProps) draws one module.
export default function Grid({ order, hidden, onOrder, render, compact }) {
  const sensors = useGripSensors();
  const shown = order.filter((id) => id !== hidden);
  function onDragEnd({ active, over }) {
    if (!over || active.id === over.id) return;
    const next = arrayMove(order, order.indexOf(active.id), order.indexOf(over.id));
    localStorage.setItem('order', JSON.stringify(next));
    onOrder(next);
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={shown} strategy={rectSortingStrategy}>
        <main className={`grid${compact ? ' compact' : ''}`}>
          {shown.map((id) => <Cell key={id} id={id} render={render} />)}
        </main>
      </SortableContext>
    </DndContext>
  );
}

function Cell({ id, render }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = { transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 10 : undefined };
  return (
    <div ref={setNodeRef} style={style} className={`cell ${id}${isDragging ? ' dragging' : ''}`}>
      {render(id, { ...attributes, ...listeners })}
    </div>
  );
}

// The full-screen module. Dragging its grip past a quarter of the window toward the other side swaps sides.
export function FullPane({ side, onSide, children }) {
  const sensors = useGripSensors();
  function onDragEnd({ delta }) {
    const far = window.innerWidth / 4;
    const next = side === 'right' && delta.x < -far ? 'left' : side === 'left' && delta.x > far ? 'right' : side;
    if (next === side) return;
    localStorage.setItem('side', next);
    onSide(next);
  }
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <Pane>{children}</Pane>
    </DndContext>
  );
}

function Pane({ children }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: 'full' });
  const style = { transform: CSS.Translate.toString(transform), zIndex: isDragging ? 30 : undefined };
  return (
    <div ref={setNodeRef} style={style} className={`fullpane${isDragging ? ' dragging' : ''}`}>
      {children({ ...attributes, ...listeners })}
    </div>
  );
}
