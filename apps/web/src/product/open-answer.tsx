"use client";

import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang";
import { answerParts, type AnswerPart, openUIProgram } from "@prodspan/domain/answer-layout";
import { Component, createContext, Fragment, type ReactNode, useContext } from "react";
import { z } from "zod/v4";

type Slots = Partial<Record<AnswerPart, ReactNode>>;
const SlotsContext = createContext<Slots>({});

function AnswerSlot({ name }: { name: AnswerPart }) {
  return useContext(SlotsContext)[name] ?? null;
}

// Each component reads the current turn's verified data and native actions.
// There is no tool provider, model-authored URL, markup or executable expression.
const parts = answerParts.map((name) =>
  defineComponent({
    name,
    description: "Display the verified " + name + " section for this answer.",
    props: z.object({}),
    component: () => <AnswerSlot name={name} />,
  }),
);
const answer = defineComponent({
  name: "Answer",
  description: "Compose a product decision from the available sections.",
  props: z.object({ sections: z.array(z.union(parts.map((part) => part.ref))) }),
  component: ({ props, renderNode }) => (
    <div className="ps-answer-sections" data-openui="answer">
      {renderNode(props.sections)}
    </div>
  ),
});
const library = createLibrary({ root: "Answer", components: [answer, ...parts] });

class AnswerBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function OpenAnswer({ layout, slots }: { layout: AnswerPart[]; slots: Slots }) {
  const program = openUIProgram(layout);
  return (
    <AnswerBoundary
      key={program}
      fallback={
        <div className="ps-answer-sections">
          {layout.map((name) => (
            <Fragment key={name}>{slots[name]}</Fragment>
          ))}
        </div>
      }
    >
      <SlotsContext.Provider value={slots}>
        <Renderer library={library} response={program} isStreaming={false} />
      </SlotsContext.Provider>
    </AnswerBoundary>
  );
}
