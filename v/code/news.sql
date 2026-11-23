# Combined query for Tracker:
# - Returns immediate children of a given parent (or root nodes if parent is NULL).
# - For each child, includes completion status (yes/partial/no) and
#   the number of "new" assignments in its subtree for the current intern (:intern).
#
# Both recursive propagations (news flags and leaf completion) are merged into
# a single recursive CTE 'propagation' for efficiency and simplicity.

with recursive

    # ---- Newsflash CTEs (original names, with 'status' renamed to 'news') ----
    # Most recent change date (creation or modification) per assignment.
    crudate as (
        select
            assignment,
            coalesce(modified_date, start_date) as crudate
        from
            assignment
    ),

    # Last visit date of the current intern per assignment.
    visitation as (
        select
            visit.assignment,
            max(visit.date) as visitation
        from
            visit
        where
            visit.intern = :intern
        group by
            visit.assignment
    ),

    # Combine change and visit info, retaining unvisited assignments.
    joint as (
        select
            crudate.assignment,
            crudate.crudate,
            visitation.visitation
        from
            crudate
            left join visitation on visitation.assignment = crudate.assignment
    ),

    # Flag each assignment as new (1) or not (0).
    news as (
        select
            joint.assignment,
            case
                when joint.visitation is null           then 1
                when joint.visitation < joint.crudate   then 1
                else                                         0
            end as status
        from
            joint
    ),

    # ---- Tracker CTEs  ----
    # Query settings.
    settings as (
        select
            :parent as root
    ),

    # Build the subtree rooted at the selected assignment (or all root nodes if root is NULL).
    entries as (
        # Anchor: starting node(s)
        select
            assignment.assignment as pk,
            assignment.parent,
            assignment.start_date,
            assignment.end_date
        from
            assignment
            cross join settings
        where
            (settings.root is null and assignment.parent is null)
            or
            (settings.root is not null and assignment.assignment = settings.root)

        union all

        # Recursive: fetch descendants.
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

    # ---- Combined recursive propagation ----
    # For each node in 'entries', we propagate three values upward:
    #   news_status   – 1 if the node is "new" for the current intern, else 0.
    #   is_leaf       – 1 if the node has no children within 'entries', else 0.
    #   leaf_completed – 1 if the node is a leaf AND its end_date is not infinity.
    #
    # The recursion starts from every node (its own values) and moves up the parent
    # chain, carrying these values to all ancestors. At the end we sum them per ancestor
    # to get the total news count, total leaves, and completed leaves.
    propagation as (
        # Anchor: start with each node itself.
        select
            entries.pk as descendant,
            entries.pk as ancestor,
            coalesce(news.status, 0) as news_status,
            #
            # Determine if this node is a leaf: no child in 'entries'.
            case
                when not exists (
                    select *
                    from entries as child
                    where child.parent = entries.pk
                ) then 1
                else 0
            end as is_leaf,
            #
            # Leaf is completed if it's a leaf and end_date is not '9999-12-31'.
            case
                when not exists (
                    select *
                    from entries as child
                    where child.parent = entries.pk
                ) and entries.end_date <> '9999-12-31' then 1
                else 0
            end as leaf_completed
        from
            entries
            left join news on news.assignment = entries.pk

        union all

        # Recursive: move one level up to the parent.
        select
            propagation.descendant,
            entries.parent as ancestor,
            propagation.news_status,
            propagation.is_leaf,
            propagation.leaf_completed
        from
            propagation
            inner join entries on entries.pk = propagation.ancestor
        # The recursion stops when entries.parent is null, because the join fails.
    ),

    # ---- Aggregate the propagated values per ancestor ----
    # For each ancestor, compute:
    #   new_count – sum of news_status (total new assignments in its subtree)
    #   total     – sum of is_leaf (total number of leaves in its subtree)
    #   completed – sum of leaf_completed (completed leaves in its subtree)
    aggregation as (
        select
            ancestor as pk,
            sum(news_status) as new_count,
            sum(is_leaf) as total,
            sum(leaf_completed) as completed
        from
            propagation
        group by
            ancestor
    ),

    # ---- Derive completion status for every assignment ----
    # CTE renamed from 'statuses' to 'finished'.
    finished as (
        select
            aggregation.pk,
            aggregation.new_count,
            aggregation.completed,
            aggregation.total,
            case
                when aggregation.completed = 0                   then 'no'
                when aggregation.completed = aggregation.total   then 'yes'
                else                                                  'partial'
            end as status
        from
            aggregation
    ),

    # ---- Count immediate children of every assignment ----
    children as (
        select
            entries.parent as pk,
            count(*) as child_count
        from
            entries
        group by
            entries.parent
    ),

    # ---- Final result: children of the selected parent, enriched with news and completion ----
    result as (
        select
            entries.pk as id,
            assignment.name,
            assignment.description,
            assignment.sorter,
            coalesce(children.child_count, 0) as child_count,
            finished.total,
            finished.completed,
            finished.status,
            coalesce(finished.new_count, 0) as new_count
        from
            entries
            cross join settings
            inner join finished on finished.pk = entries.pk
            left join children on children.pk = entries.pk
            inner join assignment on entries.pk = assignment.assignment
        where
            (settings.root is null and entries.parent is null)
            or
            (settings.root is not null and entries.parent = settings.root)
        order by
            assignment.sorter
    )

select * from result;