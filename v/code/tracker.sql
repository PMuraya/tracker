# Display the immediate children of a selected assignment.
#
# For every displayed child, return:
#
#   id             Assignment identifier.
#   name           Assignment name.
#   description    Assignment description.
#   sorter         Display ordering value.
#   child_count    Number of immediate children.
#   total          Number of leaves in the child's subtree.
#   completed      Number of completed leaves in the child's subtree.
#   status         yes | partial | no.
#   newsflash      Number of new assignments in the child's subtree.
#
# The query parameters are defined once in the settings CTE:
#
#   root = NULL
#       Display the top-level assignments.
#
#   root = n
#       Display the immediate children of assignment n.
#
#   intern = n
#       Determine newsflash information for intern n.
#
#   selection = 'n1,n2,...'
#       Instead of the children of root, return the listed assignments,
#       wherever they are (root must then be NULL, so that every subtree
#       is built). This is used to update a few nodes without rebuilding
#       the tree. NULL means no selection.
#
# An assignment is new for the intern when:
#
#   1. The intern has never visited it; or
#   2. It was created or modified after the intern's last visit.
#
# The query builds the selected subtree only once.
# The same recursive ancestor traversal is then used to calculate both
# completion information and the newsflash count.
with recursive

    #
    # Query parameters.
    #
    # Keeping the parameters here means that the rest of the query
    # does not need to know how the values were supplied.
    #
    settings as (
        select
            :parent as root,
            :intern as intern,
            :selection as selection
    ),

    #
    # Build the assignment subtree that is relevant to this request.
    #
    entries as (

        #
        # Start with either:
        #
        #   - every top-level assignment, when root is NULL; or
        #   - the selected root assignment.
        #
        select
            assignment.assignment as pk,
            assignment.parent,
            assignment.start_date,
            assignment.end_date

        from
            assignment
            cross join settings

        where
            (
                settings.root is null
                and assignment.parent is null
            )
            or
            (
                settings.root is not null
                and assignment.assignment = settings.root
            )

        union all

        #
        # Recursively add every descendant of the selected assignment(s).
        #
        select
            assignment.assignment,
            assignment.parent,
            assignment.start_date,
            assignment.end_date

        from
            assignment
            inner join entries
                on assignment.parent = entries.pk
    ),

    #
    # Determine the latest creation/modification date of every assignment.
    #
    # modification is preferred when present; otherwise start_date is used.
    #
    crudates as (
        select
            assignment.assignment,
            coalesce(
                assignment.modified_date,
                assignment.start_date
            ) as crudate

        from
            assignment
    ),

    #
    # Determine the last time the selected intern visited each assignment.
    #
    # Assignments that have never been visited are deliberately omitted.
    # They will therefore have a NULL visitation after the left join below.
    #
    visitations as (
        select
            visit.assignment,
            max(visit.date) as visitation

        from
            visit
            cross join settings

        where
            #This expansion is important to handle cases when intern is null, since
            #visit.intern = settings.intern
            #will evaluate to null when intern is null
            (settings.intern is null and visit.intern is null)
            or
            (settings.intern is not null and visit.intern = settings.intern)

        group by
            visit.assignment
    ),

    #
    # Determine the two basic facts needed for each assignment:
    #
    #   leaf_completed
    #       1 when this assignment is a completed leaf;
    #       0 when it is an incomplete leaf;
    #       NULL when it is not a leaf.
    #
    #   newsflash
    #       1 when this assignment is new for the selected intern;
    #       0 otherwise.
    #
    facts as (
        select
            entries.pk,
            entries.parent,

            #
            # An assignment is a leaf when no assignment in the selected
            # subtree has it as its parent.
            #
            case
                when not exists (
                    select
                        1

                    from
                        entries as child

                    where
                        child.parent = entries.pk
                )
                then
                    case
                        #
                        # A leaf is completed when its end date is not
                        # the special "infinity" date.
                        #
                        when entries.end_date <> '9999-12-31' then 1
                        else 0
                    end
                else null
            end as leaf_completed,

            #
            # Determine whether this assignment is new for the intern.
            #
            case
                #
                # No visitation means the assignment is new.
                #
                when visitations.visitation is null then 1

                #
                # A change after the last visit makes the assignment new.
                #
                when visitations.visitation < crudates.crudate then 1

                #
                # Otherwise the intern has already seen its latest state.
                #
                else 0
            end as newsflash

        from
            entries
            inner join crudates
                on crudates.assignment = entries.pk
            left join visitations
                on visitations.assignment = entries.pk
    ),

    #
    # Starting with every assignment, propagate its two facts upwards
    # through the parent hierarchy.
    #
    # This single recursive traversal calculates both:
    #
    #   - completion information; and
    #   - newsflash information.
    #
    ancestor_facts as (

        #
        # Each assignment initially contributes its own facts.
        #
        select
            facts.pk,
            facts.parent,
            facts.leaf_completed,
            facts.newsflash

        from
            facts

        union all

        #
        # Move each fact to its parent.
        #
        # Eventually a fact reaches every ancestor of its originating
        # assignment within the selected subtree.
        #
        select
            parent_entry.pk,
            parent_entry.parent,
            ancestor_facts.leaf_completed,
            ancestor_facts.newsflash

        from
            ancestor_facts
            inner join entries as parent_entry
                on parent_entry.pk = ancestor_facts.parent
    ),

    #
    # Aggregate all descendant facts for every assignment.
    #
    # Because each leaf fact has been propagated to every ancestor:
    #
    #   count(leaf_completed)
    #       gives the total number of leaves.
    #
    #   sum(leaf_completed)
    #       gives the number of completed leaves.
    #
    # Because every assignment fact has also been propagated:
    #
    #   sum(newsflash)
    #       gives the number of new assignments in the subtree,
    #       including the assignment itself.
    #
    summaries as (
        select
            ancestor_facts.pk,

            #
            # COUNT ignores NULL, so only actual leaves are counted.
            #
            count(ancestor_facts.leaf_completed) as total,

            #
            # SUM ignores NULL, so this counts completed leaves.
            #
            coalesce(
                sum(ancestor_facts.leaf_completed),
                0
            ) as completed,

            #
            # Every assignment contributes either 0 or 1.
            #
            sum(ancestor_facts.newsflash) as newsflash

        from
            ancestor_facts

        group by
            ancestor_facts.pk
    ),

    #
    # Convert the completed/total leaf counts into the user-facing status.
    #
    statuses as (
        select
            summaries.pk,
            summaries.total,
            summaries.completed,

            case
                when summaries.completed = 0 then 'no'
                when summaries.completed = summaries.total then 'yes'
                else 'partial'
            end as status,

            summaries.newsflash

        from
            summaries
    ),

    #
    # Count the immediate children of every assignment in the selected
    # subtree.
    #
    children as (
        select
            entries.parent as pk,
            count(*) as child_count

        from
            entries

        group by
            entries.parent
    )

#
# Return only the nodes that should actually be displayed.
#
# When root is NULL, these are the top-level assignments.
# Otherwise, these are the immediate children of root.
#
select
    entries.pk as id,
    assignment.name,
    assignment.description,
    assignment.sorter,
    coalesce(children.child_count, 0) as child_count,
    statuses.total,
    statuses.completed,
    statuses.status,
    statuses.newsflash

from
    entries
    inner join assignment
        on assignment.assignment = entries.pk
    inner join statuses
        on statuses.pk = entries.pk
    left join children
        on children.pk = entries.pk
    cross join settings    
where
    #
    # Either the listed assignments...
    (
        settings.selection is not null
        and find_in_set(entries.pk, settings.selection)
    )
    or
    #
    # ...or the children of root (the top-level ones when root is NULL)
    (
        settings.selection is null
        and
        (
            (
                settings.root is null
                and entries.parent is null
            )
            or
            (
                settings.root is not null
                and entries.parent = settings.root
            )
        )
    )
#
# The root assignments (one per intern) with the most new assignments first,
# e.g., Divan Gitau's 35, then 1, then those with none; roots with the same
# number by the name of their intern (through workplan), e.g., "eric mungai"
# among the capitalised names, as the collation ignores case. A root without an
# intern goes by its own name. Why a subquery for the intern: a root with two
# workplan rows would otherwise be listed twice. Everything below the roots
# keeps its own sorting order, as arranged by hand
order by
    case when assignment.parent is null then statuses.newsflash end desc,
    case when assignment.parent is null then coalesce(
        (
            select min(intern.name)
            from workplan join intern on intern.intern = workplan.intern
            where workplan.assignment = assignment.assignment
        ),
        assignment.name
    ) end,
    assignment.sorter
