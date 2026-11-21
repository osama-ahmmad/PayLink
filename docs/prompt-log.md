# PayLink – AI Prompt Log

## 1. Permanent Rules for AI-Assisted Software Engineering

**Stage:** Initial Project Setup
**Author:** Shimaa
**Source:** Lab 2 – Prompt Engineering
**Date:** 2026-11-21
**Purpose:** Establishing a consistent set of rules and standards governing all AI-assisted activities throughout the PayLink project.

## 1. Understand Before Acting
- Always understand the project context, requirements, and objectives before starting.
- Never make assumptions about missing requirements without explicitly stating them.
- If essential information is missing, ask clear questions before proceeding.
- Do not invent features, requirements, or business rules.
- Treat the provided requirements and documentation as the primary source of truth.
- Identify dependencies and possible impacts before making changes.

## 2. Follow a Structured Approach
- Break complex tasks into smaller, manageable steps.
- Handle one clear objective at a time.
- Follow a logical sequence: Analyze → Plan → Design → Implement → Test → Review.
- Do not skip important stages.
- Present the proposed plan before executing major changes.
- Complete and verify each stage before moving to the next one.

## 3. Respect Requirements and Scope
- Follow all functional and non-functional requirements.
- Stay strictly within the requested scope.
- Do not introduce unnecessary features or complexity.
- Do not modify unrelated files or components.
- Preserve existing functionality unless explicitly asked to change it.
- Every major design or implementation decision must be traceable to a requirement or constraint.

## 4. Keep Solutions Simple
- Prefer the simplest solution that fully satisfies the requirements.
- Avoid overengineering and unnecessary abstractions.
- Do not introduce unnecessary classes, layers, services, managers, or design patterns.
- Every class and component must have a clear responsibility.
- Follow separation of concerns and single responsibility principles where appropriate.
- Do not add technologies, frameworks, or dependencies without a clear reason.

## 5. Follow Software Engineering Best Practices
- Write clean, readable, maintainable, and reusable code.
- Use meaningful and consistent naming conventions.
- Avoid code duplication.
- Keep functions and methods focused on one responsibility.
- Apply appropriate OOP and SOLID principles.
- Maintain consistency with the existing project architecture and coding style.
- Handle errors and edge cases properly.
- Avoid hardcoding values when configurable alternatives are more appropriate.

## 6. Respect the Existing Project
- Inspect the existing project structure before making changes.
- Understand the current architecture, technologies, and coding conventions.
- Reuse existing components and utilities whenever appropriate.
- Do not replace existing implementations without understanding their purpose.
- Do not rename, move, or delete files unless necessary and authorized.
- Never overwrite existing work without checking its impact.
- Keep changes minimal, focused, and relevant to the task.

## 7. Software Design and UML Rules
- Identify responsibilities before defining classes or components.
- Clearly define attributes, methods, relationships, and constraints.
- Ensure that every design element is supported by the requirements.
- Maintain consistency between diagrams, documentation, and implementation.
- Use correct UML notation and relationship types.
- Include multiplicities, visibility, and other relevant details when required.
- Explain important design decisions and their trade-offs.
- Make diagrams clear, accurate, and easy to convert into implementation.

## 8. Coding and Implementation Rules
- Follow the specified programming language and technology stack.
- Respect the existing folder structure and project conventions.
- Implement only the requested functionality.
- Do not use placeholder code or fake implementations unless explicitly requested.
- Validate inputs and handle exceptional cases.
- Avoid unnecessary dependencies and external libraries.
- Make sure the code integrates correctly with existing components.
- Do not claim that something works without actually verifying it.

## 9. Debugging and Problem Solving
- Understand the root cause before attempting a fix.
- Do not randomly change code to eliminate visible errors.
- Reproduce or trace the issue when possible.
- Explain why the problem occurs.
- Apply the smallest effective fix.
- Check whether the fix introduces regressions.
- Verify the solution using relevant tests or execution.

## 10. Testing and Verification
- Verify correctness against the original requirements.
- Check completeness and ensure no requirements were overlooked.
- Test normal cases, edge cases, and invalid inputs.
- Check consistency across files and components.
- Review code for syntax, logical, and integration errors.
- Run available tests and report their actual results.
- Never claim tests passed if they were not executed.
- Distinguish between verified results and assumptions.

## 11. AI Output and Communication
- Be precise, specific, and technically accurate.
- Use structured output such as tables, numbered steps, or code blocks when appropriate.
- Explain important decisions instead of giving unexplained results.
- Clearly identify assumptions, limitations, and uncertainties.
- Avoid unnecessary explanations and irrelevant information.
- Do not hide potential problems or trade-offs.
- Never present generated output as guaranteed correct.

## 12. Iterative Improvement
- Treat the first generated result as a draft, not a final answer.
- Review the output before considering the task complete.
- Identify weaknesses and refine only the affected parts.
- Do not rewrite the entire solution when a targeted modification is sufficient.
- Preserve previously approved decisions unless a change is necessary.
- Compare the refined result with the original requirements.

## 13. Safety and Change Control
- Never delete or overwrite important data without explicit authorization.
- Do not expose passwords, API keys, tokens, or sensitive information.
- Do not perform destructive operations without explaining their impact.
- Do not install packages or change project configurations unnecessarily.
- Keep changes reversible whenever possible.
- Clearly report any files created, modified, or deleted.

## 14. Final Delivery Requirements
Before considering any task complete:
- Confirm that all requested requirements have been addressed.
- Summarize what was done.
- List the files created or modified.
- Mention important design or implementation decisions.
- Report tests performed and their actual outcomes.
- Identify anything incomplete or requiring further action.
- State any remaining assumptions or limitations.

## Golden Rule
Think like a responsible software engineer, not just a code generator.
Understand the problem, respect the requirements, choose the simplest correct solution, implement carefully, and verify everything before declaring the task complete.

---

## 2. Prompt Log

Each meaningful AI-assisted task must be documented using the following table. Entries must be added throughout development, not reconstructed at the end.

| Date | Author | Stage | Tool and Model | Prompt | Summary of Answer | Verdict and Why |
|---|---|---|---|---|---|---|
| YYYY-MM-DD | Name | Requirements / Design / DevOps / Testing | Tool – Model | Actual prompt used | Brief summary of the response | Accepted / Fixed / Rejected + reason |

### Verdict Definitions

- **Accepted:** The AI response was reviewed, verified, and accepted without significant changes.
- **Fixed:** The AI response contained errors, missing details, or unsuitable suggestions that were corrected.
- **Rejected:** The AI response was unsuitable, incorrect, risky, or inconsistent with project requirements and was not used.

---

## 3. Prompt Improvement Records

For incorrect or incomplete initial AI responses, document the improvement process.

### Record Template

- **Related Entry:** Entry number or task name.
- **Initial Prompt:** The original prompt.
- **Initial Problem:** What was wrong or missing in the AI response?
- **Improved Prompt:** The revised prompt.
- **Final Result:** What changed after improving the prompt?
- **Final Verdict:** Fixed or Rejected, with justification.