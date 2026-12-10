import React, { useState } from 'react';
import { Check, FolderPlus, Plus, Trash2 } from 'lucide-react';
import type { NovaBrain } from '../types/nova';

interface ProjectsViewProps {
  brain: NovaBrain;
  onAddProject: (name: string, description: string) => void;
  onDeleteProject: (index: number) => void;
  onAddTask: (text: string) => void;
  onToggleTask: (index: number) => void;
  onDeleteTask: (index: number) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  brain,
  onAddProject,
  onDeleteProject,
  onAddTask,
  onToggleTask,
  onDeleteTask,
}) => {
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [taskText, setTaskText] = useState('');
  const [taskFilter, setTaskFilter] = useState<'all' | 'open' | 'done'>('all');

  const handleAddProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    onAddProject(projName, projDesc);
    setProjName('');
    setProjDesc('');
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskText.trim()) return;
    onAddTask(taskText);
    setTaskText('');
  };

  const filteredTasks = brain.tasks
    .map((task, idx) => ({ task, idx }))
    .filter(({ task }) => {
      if (taskFilter === 'open') return !task.done;
      if (taskFilter === 'done') return task.done;
      return true;
    });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-[#EDF1FA]">Progetti & Attività</h2>
        <p className="mt-1 text-sm text-[#9BAAC4]">
          NOVA legge i tuoi progetti e le attività aperte per aiutarti con suggerimenti mirati in chat.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Projects */}
        <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-5">
          <h3 className="text-lg font-semibold text-[#EDF1FA]">I miei progetti</h3>

          <form onSubmit={handleAddProject} className="space-y-3">
            <input
              type="text"
              value={projName}
              onChange={(e) => setProjName(e.target.value)}
              placeholder="Nome del progetto"
              className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-4 py-2.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <textarea
              rows={3}
              value={projDesc}
              onChange={(e) => setProjDesc(e.target.value)}
              placeholder="Descrizione, obiettivi o note chiave..."
              className="w-full rounded-xl border border-white/12 bg-[#0E1420] p-3.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!projName.trim()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <FolderPlus className="h-4 w-4" />
              <span>Aggiungi progetto</span>
            </button>
          </form>

          <div className="border-t border-white/8 pt-4 space-y-3">
            {brain.projects.length === 0 ? (
              <p className="text-sm text-[#9BAAC4]">
                Nessun progetto creato. Aggiungi il tuo primo progetto per condividerne il contesto con NOVA.
              </p>
            ) : (
              brain.projects.map((project, idx) => (
                <div
                  key={project.id || `${project.name}-${idx}`}
                  className="flex items-start justify-between gap-3 rounded-xl border border-white/8 bg-[#0E1420] p-4"
                >
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-[#EDF1FA]">{project.name}</h4>
                    {project.description && (
                      <p className="mt-1 text-sm text-[#AAB8CE] whitespace-pre-wrap">
                        {project.description}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-[#7D8DA8] tabular-nums">
                      Creato il {new Date(project.date).toLocaleDateString('it-IT')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(idx)}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 transition-colors cursor-pointer shrink-0"
                    aria-label={`Elimina progetto ${project.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Tasks */}
        <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-[#EDF1FA]">Attività</h3>
            <div className="inline-flex rounded-lg border border-white/10 bg-[#0E1420] p-1">
              {(
                [
                  ['all', 'Tutte'],
                  ['open', 'Aperte'],
                  ['done', 'Completate'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTaskFilter(key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    taskFilter === key ? 'bg-[#4F6DF5] text-white' : 'text-[#9BAAC4] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleAddTask} className="flex gap-2">
            <input
              type="text"
              value={taskText}
              onChange={(e) => setTaskText(e.target.value)}
              placeholder="Nuova attività..."
              className="min-h-[44px] flex-1 rounded-xl border border-white/12 bg-[#0E1420] px-4 py-2.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!taskText.trim()}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Aggiungi</span>
            </button>
          </form>

          <div className="border-t border-white/8 pt-4 space-y-2">
            {filteredTasks.length === 0 ? (
              <p className="text-sm text-[#9BAAC4]">
                Nessuna attività in questa vista.
              </p>
            ) : (
              filteredTasks.map(({ task, idx }) => (
                <div
                  key={task.id || `${task.text}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onToggleTask(idx)}
                    className="flex min-h-[36px] flex-1 items-center gap-3 text-left cursor-pointer"
                  >
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        task.done
                          ? 'border-[#4F6DF5] bg-[#4F6DF5] text-white'
                          : 'border-white/25 bg-transparent'
                      }`}
                    >
                      {task.done && <Check className="h-3.5 w-3.5" />}
                    </span>
                    <span
                      className={`text-sm ${
                        task.done ? 'line-through text-[#64748B]' : 'text-[#EDF1FA]'
                      }`}
                    >
                      {task.text}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTask(idx)}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 transition-colors cursor-pointer shrink-0"
                    aria-label="Elimina attività"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
